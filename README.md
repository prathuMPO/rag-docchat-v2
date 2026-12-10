<!-- @format -->

# DocTalk 📄💬

Chat with your documents. Upload a PDF or text file, ask questions in plain English, and get answers grounded **only** in your document, with the exact sources shown.

**🔗 Live demo:** https://doctalk-sigma.vercel.app

> ⏳ The backend runs on a free server that sleeps when nobody uses it, so the first load can take up to a minute. The app shows a "waking up" message while it starts.

![DocTalk screenshot](doctalk.png)

## Features

- Upload `.txt` or `.pdf` files (up to 5 MB), or paste text
- Ask questions; answers come only from your documents ("I don't know" if the answer isn't there)
- See the source chunks behind every answer, with similarity scores
- Search all documents, or filter to one
- Choose how many sources to use (topK, default 3)
- Delete documents
- Rate limiting per IP and CORS restricted to the frontend

## How it works

```mermaid
flowchart LR
  subgraph Storing
    A["Upload PDF / text"] --> B["Extract text"] --> C["Split into chunks<br/>150 words, 30 overlap"] --> D["Gemini embeddings<br/>3,072 numbers per chunk"] --> E[("MongoDB Atlas")]
  end
  subgraph Asking
    Q["Question"] --> QE["Embed the question"] --> VS["Atlas Vector Search<br/>top K closest chunks"] --> P["Prompt: answer ONLY<br/>from these chunks"] --> G["Gemini writes the answer"] --> R["Answer + sources"]
  end
  E -.-> VS
```

DocTalk is a **RAG** (Retrieval-Augmented Generation) app. It works in two phases.

**1. Storing a document.** When you upload a file or paste text, the backend extracts the text (using pdf-parse for PDFs), cleans up the whitespace, and splits it into chunks of 150 words with a 30-word overlap, so an idea at the edge of one chunk isn't cut off from its context. Each chunk is sent to Gemini's embedding model, which turns it into a vector of 3,072 numbers that represents its meaning. The chunks, their vectors and the file name are saved in MongoDB Atlas. Uploading a file with the same name replaces the old version.

**2. Asking a question.** The question is turned into a vector the same way. Atlas Vector Search then finds the chunks whose meaning is closest to the question (cosine similarity), across all documents or inside one chosen document. The top chunks (3 by default) and the question are sent to Gemini with an instruction to answer **only** from those chunks, and to say "I don't know" if the answer isn't there. The API returns the answer together with the source chunks and their similarity scores, so you can check exactly where the answer came from.

**Why chunks instead of the whole document?** One vector for a whole document blends all its topics into one average meaning, so the search couldn't find the one paragraph you need. Chunks give each idea its own vector. Sending only the best few chunks to Gemini also keeps the prompt small: faster, cheaper, and well inside the model's context window.

## Tech stack

| Layer    | Tech                                                                                  |
| -------- | ------------------------------------------------------------------------------------- |
| Frontend | React (Vite), deployed on Vercel                                                      |
| Backend  | Node.js, Express 5, deployed on Render                                                |
| Database | MongoDB Atlas + Atlas Vector Search (cosine similarity)                               |
| AI       | Google Gemini: `gemini-embedding-001` (embeddings), `gemini-3.5-flash-lite` (answers) |
| Other    | multer (uploads), pdf-parse, express-rate-limit, cors                                 |

## API

| Method | Route                | What it does                          |
| ------ | -------------------- | ------------------------------------- |
| POST   | `/upload`            | Store pasted text                     |
| POST   | `/upload-file`       | Store a `.txt` or `.pdf` file         |
| POST   | `/ask`               | Answer a question from the documents  |
| GET    | `/documents`         | List documents and their chunk counts |
| DELETE | `/documents/:source` | Delete one document                   |

## Run it locally

You need Node.js 20+, a MongoDB Atlas cluster, and a Gemini API key.

**1. Clone**

```bash
git clone https://github.com/prathuMPO/rag-docchat-v2.git
cd rag-docchat-v2
```

**2. Backend**

```bash
cd Backend
npm install
```

Create `Backend/.env` (see `.env.example`):

```
GEMINI_API_KEY=your_key
MONGO_URI=your_atlas_connection_string_with_db_name   # e.g. .../ragv2?...
CLIENT_URL=http://localhost:5173
```

```bash
npm start
```

**3. Atlas Vector Search index**

In Atlas, create a Vector Search index named `vector_index` on the `chunks` collection:

```json
{
  "fields": [
    {
      "type": "vector",
      "path": "embedding",
      "numDimensions": 3072,
      "similarity": "cosine"
    },
    { "type": "filter", "path": "source" }
  ]
}
```

**4. Frontend** (in a second terminal, from the project folder)

```bash
cd frontend
npm install
```

Create `frontend/.env`:

```
VITE_API_URL=http://localhost:3000
```

```bash
npm run dev
```

Open http://localhost:5173

## Known limitations

- **No user accounts yet:** everyone shares the same documents. Accounts are next.
- **5 MB file limit:** very large documents (like textbooks) are slow to process.
- **Cold starts:** the free server takes up to a minute to wake up.
- **PDF noise:** page numbers and footers end up in the extracted text.

## What I learned

- **Load environment variables before anything reads them.** One `dotenv` line in the wrong place silently turned my CORS restriction off.
- **Behind a hosting proxy, Express needs `trust proxy`.** Without it, every visitor would share one rate limit, because the app only sees the proxy's IP.
- **CORS is enforced by browsers, not servers.** It stops other websites, but not scripts or tools. Rate limiting is what actually protects the API and the Gemini quota.
