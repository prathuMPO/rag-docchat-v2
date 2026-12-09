/** @format */

// ===== 1. Load .env FIRST (everything below can read process.env) =====
require("dotenv").config();

// ===== 2. Imports =====
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const multer = require("multer");
const rateLimit = require("express-rate-limit");
const { PDFParse } = require("pdf-parse");
const { GoogleGenerativeAI } = require("@google/generative-ai");

// ===== 3. Config =====
const PORT = process.env.PORT || 3000;
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const upload = multer({
  storage: multer.memoryStorage(), // keep uploaded files in memory, not on disk
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB
});

// ===== 4. App + global middleware =====
const app = express();
app.set("trust proxy", 1); // behind Render's proxy: use the visitor's real IP
app.use(cors({ origin: process.env.CLIENT_URL })); // only our frontend may call from a browser
app.use(express.json());

// ===== 5. Rate limiters (per IP) - protect the Gemini quota =====
const askLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20, // 20 questions per IP per window
  message: { error: "Too many questions. Please wait a few minutes." },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 5, // 5 uploads per IP per hour
  message: { error: "Upload limit reached. Please try again later." },
});

// ===== 6. Database =====
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("Connected to MongoDB"))
  .catch((err) => console.log("MongoDB connection error:", err));

const chunkSchema = new mongoose.Schema({
  text: { type: String, required: true },
  embedding: { type: [Number], required: true },
  source: { type: String, required: true },
});

const Chunk = mongoose.model("Chunk", chunkSchema);

// ===== 7. Helpers =====

// Split text into overlapping word windows (150 words, 30 overlap)
function chunkText(text, size = 150, overlap = 30) {
  text = text.replace(/\s+/g, " ").trim();
  const chunks = [];
  const words = text.split(" ");

  let start = 0;
  while (start < words.length) {
    chunks.push(words.slice(start, start + size).join(" "));

    if (start + size >= words.length) {
      break;
    }
    start += size - overlap;
  }

  return chunks;
}

// Turn text into a 3,072-number vector
async function getEmbedding(text) {
  const model = genAI.getGenerativeModel({ model: "gemini-embedding-001" });
  const result = await model.embedContent(text);
  return result.embedding.values;
}

// Replace any old copy of this source, then chunk + embed + save
async function storeDocument(text, source) {
  await Chunk.deleteMany({ source });

  const chunks = chunkText(text);
  const docs = [];
  for (const chunk of chunks) {
    const embedding = await getEmbedding(chunk);
    docs.push({ text: chunk, embedding, source });
  }

  await Chunk.insertMany(docs);
  return docs.length;
}

// ===== 8. Routes =====

// POST /upload - store pasted text
app.post("/upload", uploadLimiter, async (req, res) => {
  try {
    const { text } = req.body;
    if (typeof text !== "string" || text.trim() === "") {
      return res.status(400).json({ error: "Please provide some text" });
    }

    const count = await storeDocument(text, "Pasted text");
    res.json({ message: "Document stored", chunks: count });
  } catch (err) {
    console.log("Upload error:", err);
    res.status(500).json({ error: "Failed to store document" });
  }
});

// POST /upload-file - store a .txt or .pdf file
app.post(
  "/upload-file",
  uploadLimiter, // check the limit BEFORE reading the file
  upload.single("file"),
  async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: "Please choose a file" });
      }

      const allowedTypes = ["text/plain", "application/pdf"];
      if (!allowedTypes.includes(file.mimetype)) {
        return res
          .status(415)
          .json({ error: "Only .txt and .pdf files are allowed" });
      }

      let text;
      if (file.mimetype === "application/pdf") {
        const parser = new PDFParse({ data: file.buffer });
        try {
          const result = await parser.getText({ pageJoiner: "" });
          text = result.text;
        } finally {
          await parser.destroy(); // always free the parser
        }
      } else {
        text = file.buffer.toString("utf8");
      }

      if (text.trim() === "") {
        return res.status(400).json({ error: "The file is empty" });
      }

      const count = await storeDocument(text, file.originalname);
      res.json({
        message: "Document stored",
        chunks: count,
        file: file.originalname,
      });
    } catch (err) {
      console.log("Upload-file error:", err);
      res.status(500).json({ error: "Failed to store document" });
    }
  },
);

// POST /ask - answer a question from the stored documents
app.post("/ask", askLimiter, async (req, res) => {
  try {
    const { question, topK, source } = req.body;

    if (topK !== undefined && (!Number.isInteger(topK) || topK <= 0)) {
      return res
        .status(400)
        .json({ error: "topK must be a whole number greater than 0" });
    }

    if (typeof question !== "string" || question.trim() === "") {
      return res.status(400).json({ error: "Please provide a question" });
    }

    if ((await Chunk.countDocuments()) === 0) {
      return res.status(400).json({ error: "Upload a document first" });
    }

    const questionVector = await getEmbedding(question);
    const k = topK ?? 3;

    const searchOptions = {
      index: "vector_index", // must match the index name in Atlas
      path: "embedding",
      queryVector: questionVector,
      numCandidates: k * 20, // look at more, then keep the best k
      limit: k,
    };

    if (source) {
      searchOptions.filter = { source }; // search one document only
    }

    const topChunks = await Chunk.aggregate([
      { $vectorSearch: searchOptions },
      {
        $project: {
          _id: 0,
          text: 1,
          source: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);

    const context = topChunks.map((chunk) => chunk.text).join("\n\n");

    const prompt = `You are a helpful assistant. Answer the question using ONLY the context below.
If the answer is not in the context, say "I don't know based on the document."

Context:
${context}

Question: ${question}`;

    const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite" });
    const result = await model.generateContent(prompt);

    res.json({ answer: result.response.text(), sources: topChunks });
  } catch (err) {
    console.log("Ask error:", err);
    if (err.status === 503) {
      return res.status(503).json({
        error: "The AI is busy right now - try again in a few seconds.",
      });
    }
    res.status(500).json({ error: "Failed to answer the question" });
  }
});

// GET /documents - list stored documents with chunk counts
app.get("/documents", async (req, res) => {
  try {
    const documents = await Chunk.aggregate([
      { $group: { _id: "$source", chunks: { $sum: 1 } } },
      { $project: { _id: 0, source: "$_id", chunks: 1 } },
      { $sort: { source: 1 } },
    ]);

    res.json({ documents });
  } catch (err) {
    console.log("Documents error:", err);
    res.status(500).json({ error: "Failed to load documents" });
  }
});

// DELETE /documents/:source - delete every chunk of one document
app.delete("/documents/:source", async (req, res) => {
  try {
    const { source } = req.params;
    const result = await Chunk.deleteMany({ source });

    if (result.deletedCount === 0) {
      return res.status(404).json({ error: "Document not found" });
    }

    res.json({ message: "Document deleted", deleted: result.deletedCount });
  } catch (err) {
    console.log("Delete error:", err);
    res.status(500).json({ error: "Something went wrong" });
  }
});

// ===== 9. Error handler (must come AFTER the routes) =====
app.use((err, req, res, next) => {
  console.log(err);
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "File too large (max 5 MB)" });
  }
  res.status(500).json({ error: "Something went wrong" });
});

// ===== 10. Start the server =====
app.listen(PORT, (err) => {
  if (err) {
    console.log("Server failed to start:", err.message);
    return;
  }
  console.log(`Server running on http://localhost:${PORT}`);
});
