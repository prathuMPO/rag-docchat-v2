/** @format */

import { useState, useEffect } from "react";

import "./App.css";

const API = import.meta.env.VITE_API_URL;

function App() {
  const [doc, setDoc] = useState("");
  const [chunkCount, setChunkCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [question, setQuestion] = useState("");
  const [topK, setTopK] = useState("");
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState([]);
  const [ansLoading, setAnsLoading] = useState(false);
  const [file, setFile] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [selectedSource, setSelectedSource] = useState("");
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    loadDocuments();
  }, []);

  const loadDocuments = async () => {
    const timer = setTimeout(() => setWaking(true), 3000); // slow? show message after 3s

    try {
      const res = await fetch(`${API}/documents`);

      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setDocuments(data.documents);
    } catch (err) {
      setError("Couldn't load documents. Is the backend running?");
    } finally {
      clearTimeout(timer); // fast response? cancel the timer, the message never shows
      setWaking(false); // slow response? hide the message now
    }
  };

  const uploadDoc = async () => {
    setError("");
    setLoading(true);

    try {
      const res = await fetch(`${API}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: doc }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setMessage(data.message);
      setChunkCount(data.chunks);
      loadDocuments();
    } catch (err) {
      setError("Couldn't reach the server. Is the backend running?");
    } finally {
      setLoading(false);
    }
  };

  const uploadFile = async () => {
    setError("");
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch(`${API}/upload-file`, {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setMessage(data.message);
      setChunkCount(data.chunks);
      loadDocuments();
    } catch (err) {
      setError("Couldn't reach the server. Is the backend running?");
    } finally {
      setLoading(false);
    }
  };

  const askQuestion = async () => {
    setError("");
    setAnsLoading(true);

    try {
      const res = await fetch(`${API}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topK: topK === "" ? undefined : Number(topK),
          question: question,
          source: selectedSource === "" ? undefined : selectedSource,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setAnswer(data.answer);
      setSources(data.sources);
    } catch (err) {
      setError("Couldn't reach the server. Is the backend running?");
    } finally {
      setAnsLoading(false);
    }
  };

  const deleteDocument = async (source) => {
    setError("");
    try {
      const res = await fetch(
        `${API}/documents/${encodeURIComponent(source)}`,
        {
          method: "DELETE",
        },
      );
      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }
      if (source === selectedSource) setSelectedSource("");
      loadDocuments();
    } catch (err) {
      setError("Couldn't delete the document");
    }
  };

  return (
    <div className="container">
      <header className="header">
        <h1>Talk with your documents</h1>
        {waking && (
          <div className="waking">
            ⏳ Waking up the server… The free server sleeps when nobody uses it,
            so the first load can take up to a minute.
          </div>
        )}
        <p className="subtitle">
          Upload text, ask questions, and get answers grounded only in your
          document.
        </p>
      </header>

      <div className="layout">
        {/* LEFT PANEL */}
        <div className="left">
          <div className="card">
            <h2>1. Your document</h2>
            <textarea
              value={doc}
              onChange={(e) => setDoc(e.target.value)}
              placeholder="Paste your text here. Separate paragraphs with a blank line."
            />
            <button onClick={uploadDoc} disabled={loading}>
              {loading ? "Uploading..." : "Upload"}
            </button>
            <p className="or">— or upload a .txt or .pdf file —</p>

            <input
              type="file"
              accept=".txt,.pdf"
              onChange={(e) => setFile(e.target.files[0])}
            />
            <button onClick={uploadFile} disabled={loading}>
              Upload file
            </button>
            {chunkCount > 0 && (
              <p className="success">
                {message} — {chunkCount} chunks ready.
              </p>
            )}
            <ul className="doc-list">
              {documents.map((item) => (
                <li key={item.source}>
                  <span>
                    {item.source} — {item.chunks} chunk
                    {item.chunks === 1 ? "" : "s"}
                  </span>
                  <button
                    className="delete-btn"
                    onClick={() => deleteDocument(item.source)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <h2>2. Ask a question</h2>
            <select
              className="source-select"
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value)}
            >
              <option value="">All documents</option>
              {documents.map((item) => (
                <option key={item.source} value={item.source}>
                  {item.source}
                </option>
              ))}
            </select>
            <div className="ask-row">
              <input
                type="text"
                className="question-input"
                placeholder="e.g. Which planet could float in water?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <input
                type="number"
                className="topk-input"
                placeholder="Sources (3)"
                min="1"
                value={topK}
                onChange={(e) => setTopK(e.target.value)}
              />
            </div>
            <button
              onClick={askQuestion}
              disabled={ansLoading || documents.length === 0}
            >
              {ansLoading ? "Retrieving..." : "Ask"}
            </button>
            {documents.length === 0 && !waking && (
              <p className="hint">Upload a document first.</p>
            )}
          </div>

          {error && <p className="error">{error}</p>}
        </div>

        {/* RIGHT PANEL */}
        <div className="right">
          <div className="card answer-card">
            <h2>Answer</h2>
            {answer ? (
              <>
                <p className="answer">{answer}</p>
                <h3 className="sources-title">Sources</h3>
                <ul className="sources">
                  {sources.map((chunk, i) => (
                    <li key={i} className="source">
                      <span className="score">{chunk.score.toFixed(2)}</span>
                      <div>
                        <div className="source-file">{chunk.source}</div>
                        <span>{chunk.text}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div className="empty">
                <p>Your answer will appear here.</p>
                <p className="empty-sub">
                  Answers come only from the document you upload.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;/** @format */

import { useState, useEffect } from "react";

import "./App.css";

const API = import.meta.env.VITE_API_URL;

function App() {
  const [doc, setDoc] = useState("");
  const [chunkCount, setChunkCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [question, setQuestion] = useState("");
  const [topK, setTopK] = useState("");
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState([]);
  const [ansLoading, setAnsLoading] = useState(false);
  const [file, setFile] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [selectedSource, setSelectedSource] = useState("");
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    loadDocuments();
  }, []);

  const loadDocuments = async () => {
    const timer = setTimeout(() => setWaking(true), 3000); // slow? show message after 3s

    try {
      const res = await fetch(`${API}/documents`);

      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setDocuments(data.documents);
    } catch (err) {
      setError("Couldn't load documents. Is the backend running?");
    } finally {
      clearTimeout(timer); // fast response? cancel the timer, the message never shows
      setWaking(false); // slow response? hide the message now
    }
  };

  const uploadDoc = async () => {
    setError("");
    setLoading(true);

    try {
      const res = await fetch(`${API}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: doc }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setMessage(data.message);
      setChunkCount(data.chunks);
      loadDocuments();
    } catch (err) {
      setError("Couldn't reach the server. Is the backend running?");
    } finally {
      setLoading(false);
    }
  };

  const uploadFile = async () => {
    setError("");
    setLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch(`${API}/upload-file`, {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setMessage(data.message);
      setChunkCount(data.chunks);
      loadDocuments();
    } catch (err) {
      setError("Couldn't reach the server. Is the backend running?");
    } finally {
      setLoading(false);
    }
  };

  const askQuestion = async () => {
    setError("");
    setAnsLoading(true);

    try {
      const res = await fetch(`${API}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topK: topK === "" ? undefined : Number(topK),
          question: question,
          source: selectedSource === "" ? undefined : selectedSource,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }

      setAnswer(data.answer);
      setSources(data.sources);
    } catch (err) {
      setError("Couldn't reach the server. Is the backend running?");
    } finally {
      setAnsLoading(false);
    }
  };

  const deleteDocument = async (source) => {
    setError("");
    try {
      const res = await fetch(
        `${API}/documents/${encodeURIComponent(source)}`,
        {
          method: "DELETE",
        },
      );
      const data = await res.json();

      if (!res.ok) {
        setError(data.error); // the backend's real message
        return;
      }
      if (source === selectedSource) setSelectedSource("");
      loadDocuments();
    } catch (err) {
      setError("Couldn't delete the document");
    }
  };

  return (
    <div className="container">
      <header className="header">
        <h1>Talk with your documents</h1>
        {waking && (
          <div className="waking">
            ⏳ Waking up the server… The free server sleeps when nobody uses it,
            so the first load can take up to a minute.
          </div>
        )}
        <p className="subtitle">
          Upload text, ask questions, and get answers grounded only in your
          document.
        </p>
      </header>

      <div className="layout">
        {/* LEFT PANEL */}
        <div className="left">
          <div className="card">
            <h2>1. Your document</h2>
            <textarea
              value={doc}
              onChange={(e) => setDoc(e.target.value)}
              placeholder="Paste your text here. Separate paragraphs with a blank line."
            />
            <button onClick={uploadDoc} disabled={loading}>
              {loading ? "Uploading..." : "Upload"}
            </button>
            <p className="or">— or upload a .txt or .pdf file —</p>

            <input
              type="file"
              accept=".txt,.pdf"
              onChange={(e) => setFile(e.target.files[0])}
            />
            <button onClick={uploadFile} disabled={loading}>
              Upload file
            </button>
            {chunkCount > 0 && (
              <p className="success">
                {message} — {chunkCount} chunks ready.
              </p>
            )}
            <ul className="doc-list">
              {documents.map((item) => (
                <li key={item.source}>
                  <span>
                    {item.source} — {item.chunks} chunk
                    {item.chunks === 1 ? "" : "s"}
                  </span>
                  <button
                    className="delete-btn"
                    onClick={() => deleteDocument(item.source)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <h2>2. Ask a question</h2>
            <select
              className="source-select"
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value)}
            >
              <option value="">All documents</option>
              {documents.map((item) => (
                <option key={item.source} value={item.source}>
                  {item.source}
                </option>
              ))}
            </select>
            <div className="ask-row">
              <input
                type="text"
                className="question-input"
                placeholder="e.g. Which planet could float in water?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <input
                type="number"
                className="topk-input"
                placeholder="Sources (3)"
                min="1"
                value={topK}
                onChange={(e) => setTopK(e.target.value)}
              />
            </div>
            <button
              onClick={askQuestion}
              disabled={ansLoading || documents.length === 0}
            >
              {ansLoading ? "Retrieving..." : "Ask"}
            </button>
            {documents.length === 0 && !waking && (
              <p className="hint">Upload a document first.</p>
            )}
          </div>

          {error && <p className="error">{error}</p>}
        </div>

        {/* RIGHT PANEL */}
        <div className="right">
          <div className="card answer-card">
            <h2>Answer</h2>
            {answer ? (
              <>
                <p className="answer">{answer}</p>
                <h3 className="sources-title">Sources</h3>
                <ul className="sources">
                  {sources.map((chunk, i) => (
                    <li key={i} className="source">
                      <span className="score">{chunk.score.toFixed(2)}</span>
                      <div>
                        <div className="source-file">{chunk.source}</div>
                        <span>{chunk.text}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div className="empty">
                <p>Your answer will appear here.</p>
                <p className="empty-sub">
                  Answers come only from the document you upload.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
