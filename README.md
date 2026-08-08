# RAG vs Direct Context Comparison Tool

<div align="center">

![Hero Image 1](docs/images/hero-1.png)
![Hero Image 2](docs/images/hero-2.png)
![Hero Image 3](docs/images/hero-3.png)

</div>

A Next.js application for comparing **RAG (Retrieval-Augmented Generation)** with **Direct Context Window** approaches, across production models — **Claude** and **Gemini** on **Vertex AI**, plus local **Ollama** models. Compare response quality, token usage, costs, and performance across context strategies and models, side by side.

## ⚠️ Prerequisites

Before you begin, ensure you have:

1. **[OpenRAG](https://www.openr.ag/) Server** - Running and accessible with API key (required)
2. **GCP project with the Vertex AI API enabled** - Authenticated via `gcloud auth application-default login` (required)
3. **[Node.js](https://nodejs.org/)** 20.9 or later (required by Next.js 16)
4. **[Ollama](https://ollama.ai/)** - Installed and running locally (**optional** — only needed to compare a local model)

OpenRAG and the GCP/Vertex AI project are **required**. Ollama is **optional**.

## 🎯 What This Tool Does

Compare three columns for the same question, all driven by the models you pick in the Global Config Bar:

1. **RAG · Model A**: [OpenRAG](https://www.openr.ag/) retrieves the relevant chunks (`search.query`), then **Model A** generates the answer from just those chunks
2. **Direct · Model A**: **Model A** generates the answer from the entire document — no retrieval
3. **Direct · Model B**: **Model B** generates the answer from the entire document — no retrieval

Model A and Model B are chosen independently from the catalog — Claude or Gemini on Vertex AI, or a local Ollama model. Keeping the same model across the RAG and Direct A columns means quality deltas attribute to context strategy (RAG vs. Direct) or to the model (A vs. B), never both at once. Get detailed metrics on tokens, costs, timing, and context window usage for each column.

## ✨ Key Features

### 📑 Tabbed Interface
- **Ingest Tab**: Upload documents and configure models
- **Query Tab**: Ask questions and see three-column comparison (RAG · Model A | Direct · Model A | Direct · Model B)
- **Performance Tab**: Review query history and detailed metrics

### 🎨 Visual Filter Management
- Create and manage [OpenRAG](https://www.openr.ag/) knowledge filters
- Color-coded filter badges
- Filter documents by topic, project, or category
- Persistent filter selection across sessions

### 🤖 Model Configuration
- **Model A**: Any catalog model (Claude/Gemini via Vertex AI, or Ollama) — drives the RAG and Direct · Model A columns
- **Model B**: Any catalog model, chosen independently — drives the Direct · Model B column
- **Test Connection**: Per-model button that probes `GET /api/inference/health?model=<id>` before you spend a query on a misconfigured model
- **Knowledge Filter**: Choose which documents to query in [OpenRAG](https://www.openr.ag/)

### 📊 Comprehensive Metrics
- **Token Usage**: Input/output breakdown per column
- **Cost Analysis**: Real-time pricing from each column's actual generating model (no separate pricing-model dropdown)
- **Performance**: Retrieval time, generation time, total time
- **Context Window**: Percentage utilization tracking
- **Processing Timeline**: Event-by-event execution tracking

## 🚀 Quick Start

### Required Services

1. **[OpenRAG](https://www.openr.ag/) Server** (required)
   - Install: `uvx openrag`
   - Follow the [OpenRAG installation guide](https://docs.openr.ag/install-uvx)
   - Get your API key from OpenRAG settings

2. **GCP project with Vertex AI** (required)
   - Enable the Vertex AI API: `gcloud services enable aiplatform.googleapis.com`
   - Authenticate: `gcloud auth application-default login`
   - No API key to manage — Claude and Gemini both authenticate via Application Default Credentials (ADC)

3. **[Node.js](https://nodejs.org/)**
   - Version 20.9 or later (required by Next.js 16)
   - Verify: `node --version`

4. **[Ollama](https://ollama.ai/)** (optional — only needed to compare a local model)
   - Install from [ollama.ai](https://ollama.ai/)
   - Start the [Ollama](https://ollama.ai/) service
   - Pull at least one model: `ollama pull gpt-oss:20b`

### Installation

```bash
# Install dependencies
npm install

# Configure environment
cp .env.example .env.local
```

Edit `.env.local`:

```env
# OpenRAG Server Configuration
OPENRAG_URL=http://localhost:3000
OPENRAG_API_KEY=your_api_key_here

# Ollama Configuration
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_DEFAULT_MODEL=gpt-oss:20b
OLLAMA_TIMEOUT=120000
OLLAMA_DEBUG_LOGGING=false

# GCP / Vertex AI (auth via ADC: gcloud auth application-default login)
GOOGLE_CLOUD_PROJECT=your-project-id
CLAUDE_VERTEX_REGION=eu
GEMINI_VERTEX_LOCATION=europe-west2
```

Notes:
- `OPENRAG_URL` / `OPENRAG_API_KEY` — **required**.
- `GOOGLE_CLOUD_PROJECT` — **required**; the GCP project with the Vertex AI API enabled. The app fails loudly at startup if this is missing.
- `CLAUDE_VERTEX_REGION` — optional, defaults to `eu`. Switch to `global` if a Claude model isn't served in the EU region yet.
- `GEMINI_VERTEX_LOCATION` — optional, defaults to `europe-west2`.
- `OLLAMA_*` — optional; only needed to compare a local model.

### Run Development Server

OpenRAG's default port is `3000` (see `OPENRAG_URL` above), so run this app on a different port:

```bash
PORT=3020 npm run dev
```

Open [http://localhost:3020](http://localhost:3020) (or whichever port you chose)

### Production Build

```bash
npm run build
npm start
```

## 🔑 Credential Identities

Which identity authenticates each outbound call:

| Identity | Authenticates to | Used by |
|---|---|---|
| ADC user credentials (`gcloud auth application-default login`) | Vertex AI `aiplatform` endpoints, `cloud-platform` scope | Claude (`claude:*`) **and** Gemini (`gemini:*`) — both providers, the same login |
| `OPENRAG_API_KEY` | OpenRAG server (`OPENRAG_URL`) | RAG retrieval (`search.query`) |
| *(none)* | Ollama, local, unauthenticated | Ollama models (`ollama:*`) |

Claude and Gemini never see `OPENRAG_API_KEY`, and OpenRAG never sees GCP credentials — each provider's client is constructed with only the config it needs (see [`provider-registry.ts`](src/lib/rag-comparison/clients/provider-registry.ts)).

## 🧪 Manual Smoke Test

A live check against real Vertex AI and OpenRAG — not part of the automated test suite (`npx jest`), which mocks all of this. Run it after any change to the inference clients, env schema, or query route.

1. **Add GCP config to `.env.local`** (required var, plus the two optional overrides):
   ```env
   GOOGLE_CLOUD_PROJECT=your-project-id
   # Optional — only if the defaults don't fit your setup:
   # CLAUDE_VERTEX_REGION=eu
   # GEMINI_VERTEX_LOCATION=europe-west2
   ```
2. **Authenticate ADC:**
   ```bash
   gcloud auth application-default login
   ```
3. **Start the dev server** (port `3020`, so it doesn't clash with OpenRAG on `3000`):
   ```bash
   PORT=3020 npm run dev
   ```
4. **Health-check both default models** — each must return `{"ok":true}`:
   ```bash
   curl "http://localhost:3020/api/inference/health?model=claude:claude-opus-5"
   curl "http://localhost:3020/api/inference/health?model=gemini:gemini-3.1-pro"
   ```
   A `{"ok":false,"code":...,"message":...}` response tells you what to fix: `AUTH_ERROR` → re-run the ADC login or check `GOOGLE_CLOUD_PROJECT`; `MODEL_NOT_FOUND` → check the model ID or try `CLAUDE_VERTEX_REGION=global` / a different `GEMINI_VERTEX_LOCATION`.
5. **Upload a test document** on the Ingest tab — your bot's JSON knowledge file (or any `.txt`, `.md`, `.pdf`, `.docx`, or `.doc` file).
6. **Run one query** on the Query tab — enter any question about the document and submit.
7. **Verify the results:**
   - All three columns (**RAG · Model A**, **Direct · Model A**, **Direct · Model B**) return an answer.
   - The **RAG · Model A** column shows a "Retrieved Sources" list under the answer.
   - **Direct · Model A** and **Direct · Model B** both show a non-zero cost — Vertex models are never free, so `$0.00` there means the pricing lookup is broken, not that the call was free.

## 📖 How to Use

### 1. Configure Models (Global Config Bar)
- **Model A**: Select a model (Claude, Gemini, or Ollama) — drives the RAG and Direct · Model A columns
- **Model B**: Select a model independently — drives the Direct · Model B column
- **Test connection**: Click next to either selector to confirm the model is reachable before querying
- **Knowledge Filter**: Choose filter or create new one

### 2. Upload Documents (Ingest Tab)
- Drag & drop or browse for files
- Supported: TXT, MD, JSON, PDF, DOCX, DOC
- Documents processed for both RAG indexing and Direct full-document storage, side by side
- View processing results and statistics

### 3. Ask Questions (Query Tab)
- Enter your question
- See three-column comparison:
  - **RAG · Model A**: [OpenRAG](https://www.openr.ag/) retrieves the relevant chunks (`search.query`), then **Model A** generates an answer using only those chunks — sources are listed under the answer
  - **Direct · Model A**: **Model A** generates an answer from the entire document, no retrieval
  - **Direct · Model B**: **Model B** generates an answer from the entire document, no retrieval — same document as Direct · Model A, different model

### 4. Analyze Performance (Performance Tab)
- Review last 10 (or all) queries
- Compare speed, tokens, and costs
- View detailed metric breakdowns
- Replay previous queries

## 🛠️ Technology Stack

### Document Processing
- **[pdf-parse](https://www.npmjs.com/package/pdf-parse)** - PDF text extraction
- **[mammoth](https://www.npmjs.com/package/mammoth)** - DOCX text extraction
- **[canvas](https://www.npmjs.com/package/canvas)** - PDF rendering support

### AI & RAG
- **[OpenRAG SDK](https://www.openr.ag/) 0.2.2** - RAG retrieval
- **[@anthropic-ai/vertex-sdk](https://www.npmjs.com/package/@anthropic-ai/vertex-sdk)** - Claude on Vertex AI
- **[@google/genai](https://www.npmjs.com/package/@google/genai)** - Gemini on Vertex AI
- **[@anthropic-ai/sdk](https://www.npmjs.com/package/@anthropic-ai/sdk)** - Typed error classes for Claude/Vertex responses (see [ADR 0001](docs/adr/0001-vertex-sdk-adoption.md))
- **[js-tiktoken](https://www.npmjs.com/package/js-tiktoken)** - Token counting
- **[Zod](https://zod.dev/)** - Schema validation

## 📊 Supported Models

Qualified model IDs (`provider:modelId`, e.g. `claude:claude-opus-5`) key every selector, history entry, and chart — see [ADR 0001](docs/adr/0001-vertex-sdk-adoption.md). The full catalog with pricing and context windows lives in [`src/lib/constants/inference-models.ts`](src/lib/constants/inference-models.ts); each entry carries its own `sourceUrl` and `lastVerified` date. **Re-verify pricing against the source before adding a model.**

### Claude on Vertex AI (`claude:*`)

| Model ID | Context | Max Output | Input / 1M tok | Output / 1M tok |
|---|---|---|---|---|
| `claude:claude-opus-5` | 1,000,000 | 128,000 | $5.00 | $25.00 |
| `claude:claude-sonnet-5` | 1,000,000 | 128,000 | $3.00* | $15.00* |
| `claude:claude-haiku-4-5` | 200,000 | 64,000 | $1.00 | $5.00 |

\* `claude-sonnet-5` has intro pricing of $2.00 / $10.00 per 1M through 2026-08-31; the catalog uses standard post-intro rates.

Source: [Anthropic's pricing page](https://platform.claude.com/docs/en/pricing), cross-checked against [Vertex AI's Claude pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing#claude-models). Last verified 2026-08-06.

### Gemini on Vertex AI (`gemini:*`)

| Model ID | Context | Max Output | Input / 1M tok | Output / 1M tok | Long-context (≥200K input) |
|---|---|---|---|---|---|
| `gemini:gemini-3.1-pro` | 1,048,576 | 65,536 | $2.00 | $12.00 | $4.00 / $18.00 |
| `gemini:gemini-3.6-flash` | 1,048,576 | 65,536 | $1.50 | $7.50 | — |
| `gemini:gemini-2.5-pro` | 1,048,576 | 65,536 | $1.25 | $10.00 | $2.50 / $15.00 |
| `gemini:gemini-2.5-flash` | 1,048,576 | 65,536 | $0.30 | $2.50 | — |

Source: [Vertex AI generative AI pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing) (global endpoint rates). Last verified 2026-08-06.

### [Ollama](https://ollama.ai/) Models (`ollama:*`, local inference)
- Auto-detected from your [Ollama](https://ollama.ai/) installation
- Supports all [Ollama](https://ollama.ai/)-compatible models
- Zero API cost

**Defaults:** Model A = `claude:claude-opus-5`, Model B = `gemini:gemini-3.1-pro`.

## 🎓 When to Use Each Approach

### RAG (Retrieval-Augmented Generation)
**Best for:**
- Large document sets and knowledge bases
- Searching across multiple documents
- Documents exceeding context windows
- Documents frequently updated
- Cost efficiency: only relevant chunks processed, much less tokens used
- Pay token cost upfront for indexing, then costs diminish over time
- Automatic format handling via [OpenRAG](https://www.openr.ag/) and Docling

**Trade-offs:**
- May miss context outside retrieved chunks
- May be slower than direct context for smaller documents

### Direct (Full Context)
**Best for:**
- Maximum accuracy - entire document in context
- Fast inference - no retrieval overhead
- Smaller documents within context limits
- Baseline comparison against RAG, or model-vs-model comparison (Direct · Model A vs. Direct · Model B)

**Trade-offs:**
- Higher token costs (pay on every ingest/query)
- Hard limit on document size (context window)
- Performance and accuracy can degrade when pushing past effective context
- Not shared across users

## 🚧 Known Limitations

- **Lint has itemized pre-existing debt.** `npm run lint` exits `1` — 11 errors and 316 warnings, all catalogued with file, line, rule, and reason in [`documents/cross-check/022-20260807-2232.md`](documents/cross-check/022-20260807-2232.md). None were introduced by the Vertex model comparison work; type-check, tests, and build are clean.
- **`next lint` → ESLint 10 migration.** Next.js 16 removed `next lint`; this branch replaced it with a flat-config `eslint.config.mjs`, including a documented workaround for an `eslint-plugin-react` / ESLint 10 incompatibility. Root cause and fix are in the same cross-check report.

## 🤝 Contributing

Contributions welcome! Please:

1. Fork the repository
2. Create a feature branch
3. Add tests for new features
4. Ensure type checking passes
5. Submit a pull request

## 📄 License

MIT License - see LICENSE file for details
