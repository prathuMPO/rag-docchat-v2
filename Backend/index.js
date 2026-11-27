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
const cors = require("cors");

const { GoogleGenerativeAI } = require("@google/generative-ai");

require("dotenv").config();

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

app.use(express.json());
app.use(cors());

const PORT = 3000;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("Conneted to MongoDB"))
  .catch((err) => console.log(`MongoDB connection error:`, err));

const chunksScehma = new mongoose.Schema({
  text: { type: String, required: true },
  embedding: { type: [Number], required: true },
});

let Chunk = mongoose.model("Chunk", chunksScehma);

// let vectorStore = [];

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

function cosineSimilarity(a, b) {
  let dot = 0;
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    sumA += a[i] * a[i];
    sumB += b[i] * b[i];
  }

  return dot / (Math.sqrt(sumA) * Math.sqrt(sumB));
}

function findMostRelevant(questionEmbedding, chunks, topK = 3) {
  const scoreVector = chunks.map((item) => ({
    text: item.text,
    score: cosineSimilarity(questionEmbedding, item.embedding),
  }));

  scoreVector.sort((a, b) => b.score - a.score);

  return scoreVector.slice(0, topK);
}

async function storeDocument(text) {
  await Chunk.deleteMany({});

  const chunks = chunkText(text);
  let docs = [];
  for (const chunk of chunks) {
    const embedding = await getEmbedding(chunk);
    docs.push({ text: chunk, embedding: embedding });
  }

  await Chunk.insertMany(docs);

  return docs.length;
}

app.post("/upload", async (req, res) => {
  try {
    const { text } = req.body;
    if (typeof text !== "string" || text.trim() === "") {
      return res.status(400).json({ error: "Please provide some text" });
    }

    const count = await storeDocument(text);
    res.json({ message: "Document Stored", chunks: count });
  } catch (err) {
    res.status(500).json({ error: "Failed to get Embedding" });
  }
});

// console.log(cosineSimilarity([1, 0], [0, 1])); // expect 0
// console.log(cosineSimilarity([1, 2], [2, 4])); // expect ~1

app.post("/ask", async (req, res) => {
  try {
    const { question, topK } = req.body;
    if (topK !== undefined && (!Number.isInteger(topK) || topK <= 0)) {
      return res
        .status(400)
        .json({ error: "topK must be a whole number greater than 0" });
    }

    if (typeof question !== "string" || question.trim() === "") {
      return res.status(400).json({ error: "Please provide Question:" });
    }

    const allChunks = await Chunk.find();

    if (allChunks.length === 0) {
      return res.status(400).json({ error: "Upload a document first" });
    }

    const embeddedQuestion = await getEmbedding(question);
    const topChunks = findMostRelevant(embeddedQuestion, allChunks, topK);

    const context = topChunks.map((item) => item.text).join("\n\n");

    const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite" });

    const prompt = `You are a helpful assistant. Answer the question using ONLY the context below.
If the answer is not in the context, say "I don't know based on the document."

Context:
${context}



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

app.post("/upload-file", upload.single("file"), async (req, res) => {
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
    const count = await storeDocument(text);
    res.json({
      message: "Document stored",
      chunks: count,
      file: req.file.originalname,
    });
  } catch (err) {
    console.log("error", err);
    res.status(500).json({ error: "Failed to store document" });
  }
});

app.use((err, req, res, next) => {
  console.log(err);
  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "File too large (max 5 MB)" });
  } else {
    return res.status(500).json({ error: "SOmething went wrong!!" });
  }
});

app.listen(PORT, (err) => {
  if (err) {
    console.log("Server failed to start:", err.message);
    return;
  }
  console.log(`Server running on http://localhost:${PORT}`);
});
