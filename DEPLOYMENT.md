# Deployment Document — Team 5 Financial Literacy Service

## 1. Architecture overview
The system uses a React + TypeScript frontend, a FastAPI backend, PostgreSQL 16 with pgvector for relational, JSON and vector data, Redis for the answer cache, and a Spark container for batch processing. The frontend calls FastAPI through an Nginx `/api` proxy. The backend reads and writes PostgreSQL and uses Redis only as a cache.

![System architecture](docs/architecture.svg)

Data flow is shown in [docs/data-flow.svg](docs/data-flow.svg) and the schema in [docs/database-schema.md](docs/database-schema.md).

## 2. Services and ports
| Service | Image / language | Local port | Internal or exposed |
|---|---|---:|---|
| Frontend | React/TypeScript, served by Nginx | 5173 → 80 | Exposed locally |
| Backend | Python 3.12, FastAPI/Uvicorn | 8000 → 8605 | Exposed locally; Nginx proxies `/api` to `backend:8605` |
| PostgreSQL + pgvector | `pgvector/pgvector:pg16` | 5433 → 5432 | Exposed for local development; internal in production |
| Redis | `redis:7-alpine` | none | Internal to the Compose network |
| Spark | `spark/Dockerfile` (Spark 3.5.7, Java 17) | none | Internal; idle until a job is submitted |
| Ollama (optional) | `ollama/ollama` | none | Internal; started with `--profile local-llm` |

Ports are local-development defaults. The backend container listens on 8605, the port coordinated for the course's private cloud.

## 3. Data and storage
- PostgreSQL/pgvector stores ticker metadata, daily price bars, news/search results, article chunks with embeddings, the ontology, Spark-computed risk profiles, search history, and `raw_payloads`, the JSONB archive of every external API response. Data persists in Docker volume `postgres_data`.
- Redis stores generated `/ask` answers. Local data persists in `redis_data`, but PostgreSQL remains the source of truth.
- Spark writes Bronze, Silver and Gold Parquet and saved models under `spark/output/` (not committed).
- Do not store API credentials, account numbers, or holdings in Git or this starter database.

## 4. Configuration
| Variable | Purpose |
|---|---|
| `POSTGRES_DB` | PostgreSQL database name |
| `POSTGRES_USER` | PostgreSQL user |
| `POSTGRES_PASSWORD` | Local database password |
| `DATABASE_URL` | Backend PostgreSQL connection string |
| `REDIS_URL` | Backend Redis connection string |
| `CORS_ORIGINS` | Allowed browser origins |
| `ALPHA_VANTAGE_API_KEY` | Optional second market-data source; prices come from yfinance when unset |
| `ALPHA_VANTAGE_DAILY_LIMIT` | Calls allowed per rolling 24h window (default 25, the free tier) |
| `TAVILY_API_KEY` | News/search ingestion |
| `HF_TOKEN` | Hugging Face token for the hosted model |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_PROVIDER` | OpenAI-compatible model endpoint; `http://ollama:11434/v1` with the optional `local-llm` compose profile |
| `LLM_TIMEOUT_SECONDS` | Model call timeout (raise for CPU-only local models) |
| `PUBLIC_API_URL` | Base URL shown in citations for evidence served by this API |
| `ASK_CACHE_TTL_SECONDS` | How long generated `/ask` answers stay in Redis (default 86400; 0 disables) |

Use local `.env` or deployment secret management for actual values. Commit `.env.example` only.

## 5. Running locally on Docker
1. Install Docker Desktop/Engine with Compose.
2. Clone the repository and enter its directory.
3. Copy `.env.example` to `.env`. Provider keys are optional for the demo.
4. Run `scripts/demo-setup.sh`. It builds and starts the stack under the Compose project name `finlit`, applies every SQL migration, seeds prices and company data, runs the Spark jobs if risk profiles are missing, loads the committed demo answers, and verifies one question end to end. It is safe to re-run; `--fresh` wipes this project's volumes first.
5. Check: `curl http://localhost:8000/health`, `curl http://localhost:8000/db/health`, and `curl http://localhost:8000/cache/health`.
6. Open the frontend at `http://localhost:5173`; API docs at `http://localhost:8000/docs`.
7. Stop with `docker compose -p finlit down`. Adding `-v` also permanently deletes the volumes, including the archived API payloads and the local model.

A plain `docker compose up --build` starts the services without seeding data; see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the individual commands.

## 6. Private k3s cloud deployment
**Not part of this repository.** The system is packaged and tested on Docker Compose. Deployment to the course's k3s cluster (services, secrets, ingress, persistent volume claims) is configured by the instructor; only the backend container port (8605) was aligned for it. Do not assume local ports are production ports.

## 7. Known issues and next steps
yfinance and Tavily ingestion is wired in with a persistent raw-payload cache; Alpha Vantage is supported behind a daily budget guard but unused because the free tier gates the adjusted-price endpoint. Redis caches generated `/ask` answers (`ASK_CACHE_TTL_SECONDS`); provider API payloads are cached in PostgreSQL `raw_payloads`. Embeddings (MiniLM-L6, 384-d) and pgvector similarity search are implemented and feed `POST /ask`; Spark computes daily returns, rolling volatility, drawdown and beta per symbol-quarter. Event/price joins with window returns and retry/backoff on transport errors remain open. Before deployment, keep database/cache ports private and use managed secrets.
