/** @format */

const express = require("express");
const { PDFParse } = require("pdf-parse");
const multer = require("multer");
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});
const mongoose = require("mongoose");

const app = express();
app.set("trust proxy", 1);

const rateLimit = require("express-rate-limit");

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

const cors = require("cors");

const { GoogleGenerativeAI } = require("@google/generative-ai");

require("dotenv").config();

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

app.use(express.json());
app.use(cors());

const PORT = process.env.PORT || 3000;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("Connected to MongoDB"))
  .catch((err) => console.log(`MongoDB connection error:`, err));

const chunksScehma = new mongoose.Schema({
  text: { type: String, required: true },
  embedding: { type: [Number], required: true },
  source: { type: String, required: true },
});

const Chunk = mongoose.model("Chunk", chunksScehma);

function chunkText(text, size = 150, overlap = 30) {
  text = text.replace(/\s+/g, " ").trim();
  const chunks = [];
  const words = text.split(" ");

  let start = 0;
  while (start < words.length) {
    const chunkedWords = words.slice(start, start + size).join(" ");
    chunks.push(chunkedWords);

    if (start + size >= words.length) {
      break;
    } else {
      start += size - overlap;
    }
  }

  return chunks;
}

async function getEmbedding(text) {
  const model = genAI.getGenerativeModel({ model: "gemini-embedding-001" });

  const result = await model.embedContent(text);
  const embeddedText = result.embedding.values;

  return embeddedText;
}

async function storeDocument(text, source) {
  await Chunk.deleteMany({ source });
  const chunks = chunkText(text);
  let docs = [];
  for (const chunk of chunks) {
    const embedding = await getEmbedding(chunk);
    docs.push({ text: chunk, embedding: embedding, source: source });
  }

  await Chunk.insertMany(docs);

  return docs.length;
}

app.post("/upload", uploadLimiter, async (req, res) => {
  try {
    const { text } = req.body;
    if (typeof text !== "string" || text.trim() === "") {
      return res.status(400).json({ error: "Please provide some text" });
    }

    const count = await storeDocument(text, "Pasted text");
    res.json({ message: "Document Stored", chunks: count });
  } catch (err) {
    res.status(500).json({ error: "Failed to get Embedding" });
  }
});

app.post("/ask", askLimiter, async (req, res) => {
  try {
    const { question, topK, source } = req.body;
    if (topK !== undefined && (!Number.isInteger(topK) || topK <= 0)) {
      return res
        .status(400)
        .json({ error: "topK must be a whole number greater than 0" });
    }

    if (typeof question !== "string" || question.trim() === "") {
      return res.status(400).json({ error: "Please provide Question:" });
    }

    if ((await Chunk.countDocuments()) === 0) {
      return res.status(400).json({ error: "Upload a document first" });
    }

    const embeddedQuestion = await getEmbedding(question);
    const k = topK ?? 3;

    const searchOptions = {
      index: "vector_index", // must match the name in Atlas exactly
      path: "embedding", // the field to search
      queryVector: embeddedQuestion,
      numCandidates: k * 20, // how many to look at before choosing the best k
      limit: k, // how many to return
    };

    if (source) {
      searchOptions.filter = { source }; // decide BEFORE the aggregate
    }

    const topChunks = await Chunk.aggregate([
      { $vectorSearch: searchOptions },
      {
        $project: {
          _id: 0,
          text: 1,
          score: { $meta: "vectorSearchScore" },
          source: 1,
        },
      },
    ]);

    const context = topChunks.map((item) => item.text).join("\n\n");

    const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite" });

    const prompt = `You are a helpful assistant. Answer the question using ONLY the context below.
If the answer is not in the context, say "I don't know based on the document."

Context:${context}
Question: ${question}`;

    const result = await model.generateContent(prompt);
    const responseText = result.response.text();
    res.json({ answer: responseText, sources: topChunks });
  } catch (err) {
    console.log("Error", err);
    if (err.status === 503) {
      return res.status(503).json({
        error: "The AI is busy right now - try again in a few seconds.",
      });
    }
    res.status(500).json({ error: "Failed to answer the question" });
  }
});

app.post(
  "/upload-file",
  uploadLimiter,
  upload.single("file"),
  async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: "Please choose a file" });
      }

      // 2. Is it a type we accept?
      const types = ["text/plain", "application/pdf"];
      if (!types.includes(file.mimetype)) {
        return res.status(415).json({ error: "Please upload text file only." });
      }

      let text;

      if (file.mimetype === "application/pdf") {
        const parser = new PDFParse({ data: file.buffer }); // before try → both rooms can see it

        try {
          const result = await parser.getText({ pageJoiner: "" });
          text = result.text; // fill the outside box
        } finally {
          await parser.destroy(); // runs no matter what
        }
      } else {
        text = req.file.buffer.toString("utf8");
      }

      if (text.trim() === "") {
        return res.status(400).json({ error: "The file is empty" });
      }
      const count = await storeDocument(text, file.originalname);
      res.json({
        message: "Document stored",
        chunks: count,
        file: req.file.originalname,
      });
    } catch (err) {
      console.log("error", err);
      res.status(500).json({ error: "Failed to store document" });
    }
  },
);

app.get("/documents", async (req, res) => {
  try {
    const documents = await Chunk.aggregate([
      { $group: { _id: "$source", chunks: { $sum: 1 } } },
      { $project: { _id: 0, source: "$_id", chunks: 1 } },
      { $sort: { source: 1 } },
    ]);

    res.json({ documents });
  } catch (err) {
    return res.status(500).json({ error: "Failed to show stored docs" });
  }
});

app.delete("/documents/:source", async (req, res) => {
  try {
    const { source } = req.params;
    const result = await Chunk.deleteMany({ source });

    if (result.deletedCount === 0) {
      return res.status(404).json({ error: "Document not found" });
    } else {
      return res.json({
        message: "Document Deleted",
        deleted: result.deletedCount,
      });
    }
  } catch (error) {
    console.log("Error:", error);
    return res.status(500).json({ error: "Something went wrong" });
  }
});

app.use((err, req, res, next) => {
  console.log(err);
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "File too large (max 5 MB)" });
  } else {
    return res.status(500).json({ error: "Something went wrong!!" });
  }
});

app.listen(PORT, (err) => {
  if (err) {
    console.log("Server failed to start:", err.message);
    return;
  }
  console.log(`Server running on http://localhost:${PORT}`);
});
