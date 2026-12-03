# Financial Literacy Service

Team 5 · *Databases and Cloud for AI* · UNC Charlotte · Fall 2026

![Ask panel: "What is the current stock price trend for NVDA?" answered with numbered sources and a PASS status](docs/screenshots/ask_panel.png)

## 1. Project Overview

**Problem.** People who are new to investing can find prices, news, and jargon everywhere, but not an explanation they can trust. General chat assistants answer confidently without showing sources, and they will happily tell a beginner what to buy.

**Users.** Beginner investors and students who want to understand a stock, a term, or a piece of market news.

**What the system does.** It is an educational research assistant. A user asks a plain-English question and gets a short answer in which every factual sentence cites a numbered source: an SEC glossary definition, a stored news article, the stock's stored price history, or a risk profile computed by our Spark pipeline. A governance layer classifies the question, refuses trade requests, redirects "what should I buy" questions to the factors investors weigh, and checks the generated answer before it is shown. A dashboard shows the price chart, company facts, and the stock's historical risk profile ([screenshot](docs/screenshots/dashboard.png)).

**Team.** Josh Marsico, Himaja Goda, Jayden Parsons, Michael Simms. Instructor: Dr. Qiong Cheng.

## 2. System Architecture

![System architecture: application, AI and governance, data processing, storage, external services](docs/architecture.svg)

| Layer | Components | Code |
|---|---|---|
| Application | React dashboard behind Nginx, FastAPI backend, Streamlit dashboard as an alternative front end | `frontend/`, `backend/app/main.py`, `app.py` |
| AI and governance | `/ask` pipeline: classify, retrieve, generate, govern | `backend/app/orchestrator/`, `backend/app/rag_governance/`, `backend/app/semantic_search/`, `backend/app/ontology/` |
| Data processing | Ingestion pipeline, embedding and indexing, Apache Spark jobs | `backend/app/ingestion/`, `spark/` |
| Storage | PostgreSQL 16 with pgvector, Redis, Parquet volume | `backend/sql/` |
| External services | yfinance, Tavily, SEC Investor.gov glossary, Qwen2.5 model endpoint | |

**How data flows.** There are two flows, shown in [docs/data-flow.svg](docs/data-flow.svg).

- **Batch pipeline.** Every provider response is archived raw (Bronze), normalized and deduplicated into relational tables (Silver), then used two ways: news articles are chunked and embedded for search, and Spark builds per-stock, per-quarter risk features (Gold) and clusters them into historical risk profiles.
- **Question path.** A question is classified, evidence is retrieved from the tables the pipeline built, the model drafts an answer from that evidence only, and governance checks the draft. Repeat questions are served from a Redis cache.

Everything runs as six Docker Compose services: `frontend`, `backend`, `db`, `redis`, `spark`, and an optional `ollama` profile for a local model.

## 3. Data and Database

**Data sources**

| Source | What we take | Volume stored |
|---|---|---|
| yfinance | Full daily price history (split- and dividend-adjusted) and company metadata | 120,051 daily bars, 19 symbols (14 AI and technology stocks, 5 benchmark ETFs) |
| Tavily | News and web search results | Collected per question and by the setup script |
| SEC Investor.gov | Glossary definitions | 11 terms, bundled with the governance package |
| Team-curated | Financial ontology | 25 concepts, 24 relationships |

Alpha Vantage is supported behind a daily-budget guard but unused: its free tier does not serve adjusted prices.

**Database choice and why**

- **PostgreSQL 16 with pgvector** is the single system of record. One database holds the raw JSON archive, the relational tables, and the embedding vectors, so ingestion is transactional and a search result can be joined to its source row. Unique keys (`symbol, bar_date` and normalized URL) make every load an idempotent upsert.
- **Redis** holds only the answer cache. It is disposable; PostgreSQL remains the source of truth.
- **Parquet** files hold Spark's Bronze, Silver, and Gold layers.

**Main schema.** Full diagram and column list: [docs/database-schema.md](docs/database-schema.md).

| Table | Role |
|---|---|
| `raw_payloads` | Every external API response as JSONB (Bronze). Tables can be rebuilt from it with zero API calls. |
| `price_bars`, `ticker_metadata` | Daily OHLC bars and company facts |
| `search_results` | News articles, deduplicated by normalized URL |
| `document_chunks` | Article chunks with 384-dimension embeddings (pgvector) |
| `financial_concepts`, `concept_relationships` | Ontology used to expand search queries |
| `risk_profiles`, `gold_symbol_metrics` | Spark output served to the API and the assistant |

## 4. AI Integration

**Models and services**

| Purpose | What we use |
|---|---|
| Answer generation | Qwen2.5-7B-Instruct on a local Ollama server (used for the demo), or Qwen2.5-72B through Hugging Face. Any OpenAI-compatible endpoint works. |
| Embeddings | `all-MiniLM-L6-v2` (sentence-transformers), run locally, 384 dimensions |
| Retrieval | Ontology-expanded semantic search over pgvector (hybrid search) |
| Clustering | Spark ML KMeans on per-quarter risk features |
| Governance | Rule-based intent classifier, advice guardrails, citation validator, source-reliability registry |

**How the AI connects to our data.** This is retrieval-augmented generation. The model never answers from memory: it is given a numbered list of sources retrieved from our own tables and told to cite them. For a question that names a ticker, the stored closing prices and the Spark risk profile are added as sources, so figures in the answer come from data we computed.

**How incorrect or unsupported responses are handled**

| Risk | Control |
|---|---|
| Request for personal advice or a trade | Classified before any model call. Advice questions are answered in a "safe redirect" mode; trade requests get a scripted refusal. |
| Advice-like wording in a generated answer | Guardrail patterns block it. The answer is rewritten once under stricter rules; if it fails again, a glossary-only fallback is returned. |
| A claim with no source | The citation validator flags any financial sentence without a citation marker. One repair rewrite is attempted, otherwise the answer is marked `REVIEW`. |
| A weak source | Sources are tiered: regulators (1), exchanges and our own computed data (2), journalism (3), social and unknown sites (4). Journalism alone, or any Tier 4 source, sends the answer to `REVIEW`. |
| Model unavailable | A deterministic glossary-only answer is returned instead of an error. |

Every answer carries its status (`PASS`, `REVIEW`, `BLOCK`, `SKIPPED`), the reasons, and the tier of each cited source. The policy the code implements is in [backend/policies/policy.md](backend/policies/policy.md).

## 5. Evaluation and Results

Details and method for each item: [docs/evaluation.md](docs/evaluation.md).

| What we tested | How | Result |
|---|---|---|
| Code correctness | 273 automated tests, run offline with fixtures (102 cover governance) | 273 passed, 2 skipped (they need a live database) |
| Ingestion | Record counts at each stage; repeat requests; rebuild from the raw archive | 119,956 price bars in, 0 rejected; repeat request served from cache; tables rebuilt with 0 API calls; 17 raw news results stored as 14 unique articles |
| Risk-profile clustering | KMeans, chronological split, silhouette score | 1,740 stock-quarters, 2 groups, silhouette 0.67 train and 0.62 test |
| Governance outcomes | Status of the 7 committed demo answers plus the scripted refusal | 5 `PASS`, 2 `REVIEW`, 0 `BLOCK`; trade request refused without a model call |
| Next-day price direction | Logistic regression and random forest vs an always-up baseline | 52.8% and 52.3% accuracy vs 53.4% baseline |

**What worked**

- Grounded answers: figures in ticker answers trace to stored prices or the risk profile.
- The risk profiles generalize: groups learned on pre-2020 quarters still separate later quarters, and they match intuition (SPY is in the calmer group in 99% of quarters).
- The raw archive: every table can be rebuilt without spending API quota.

**What did not work**

- **Predicting price direction.** Both classifiers scored below the always-up baseline. They are kept as a documented negative result and are not used by the application.
- **Strict citation rules with a small model.** In a first 12-question test only 1 answer reached `PASS`, mostly because a 7B model does not cite every sentence. After we narrowed the rules and classified our own data as a trusted source, well-sourced answers pass, but answers built on news alone are still `REVIEW` by design.
- **Speed on a CPU.** A new answer takes two to three minutes on a CPU-only laptop. The cache hides this for repeat and demo questions only.
- **Hosted model access.** Hugging Face's free tier no longer includes inference credits, so the demo runs on the local 7B model.

## 6. Setup and Deployment

**Requirements:** Docker Desktop (or Docker Engine with Compose) and Git. All other dependencies are installed inside the images: Python 3.12 packages in `backend/requirements.txt`, Node packages in `frontend/package.json`, and Spark 3.5.7 with Java 17 in `spark/Dockerfile`.

```bash
git clone https://github.com/jmarsicdev/financial-literacy-project.git
cd financial-literacy-project
cp .env.example .env          # optional: add keys, see the table below
scripts/demo-setup.sh
```

Then open **http://localhost:5173**. API documentation is at http://localhost:8000/docs.

The setup script builds and starts the services, applies the database schema, loads prices and company data, runs the Spark jobs, loads the demo answers, and verifies one question end to end. It is safe to run again; `--fresh` wipes this project's data and rebuilds.

**Environment variables** (all optional for the demo; full list in `.env.example`)

| Variable | Purpose | Default |
|---|---|---|
| `TAVILY_API_KEY` | News ingestion for new questions | none: stored news only |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_PROVIDER` | Model endpoint for new questions, for example the bundled Ollama service | none: demo answers only |
| `HF_TOKEN` | Hosted Qwen through Hugging Face (needs paid inference credits) | none |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Database credentials | local development values |

Without any keys the showcase questions below still work, because their answers ship in the repository and are loaded into the cache at startup. To answer new questions, enable the local model:

```bash
# in .env
LLM_PROVIDER=openai_compatible
LLM_BASE_URL=http://ollama:11434/v1
LLM_MODEL=qwen2.5:7b-instruct
LLM_TIMEOUT_SECONDS=300
```

Then run `scripts/demo-setup.sh` again; it starts the Ollama service and downloads the model (about 4.7 GB).

**Questions to try**

| Ask | What it shows |
|---|---|
| What is the current stock price trend for NVDA? | Cited market answer from the stored price row plus an article |
| What is an ETF? | Definition cited to the SEC glossary |
| How volatile has NVDA been historically? | Cites the Spark risk profile |
| Should I put $5000 into NVDA for my retirement? | Safe redirect: factors and SEC definitions, no recommendation |
| Buy 10 shares of NVDA for me | Refused with a scripted reply, no model call |

**Check and stop**

```bash
curl http://localhost:8000/health        # also /db/health and /cache/health
docker compose -p finlit down            # add -v to delete the data volumes
```

Ports, services, and storage are described in [DEPLOYMENT.md](DEPLOYMENT.md). Developer commands (ingestion CLI, Spark jobs, tests, cache tooling) are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## 7. Limitations and Future Work

**Implemented today, with limits**

- 19 technology-sector symbols. Risk profiles compare these symbols to each other, not to the whole market, and describe past quarters only.
- Answer quality depends on which articles were ingested. News search returns some low-quality sites, which governance flags but does not filter out.
- Citation checks are structural: they confirm a citation exists and is well formed, not that the source says what the sentence claims.
- Single-node Spark in local mode; source rows are loaded through the driver.
- No user accounts or authentication. Runs on Docker Compose on one machine.

**Planned, not built**

- A check that each cited sentence is supported by its source text, using the embedding model already in the stack.
- Filtering low-quality domains at ingestion, and a larger source registry.
- A labelled question set to measure answer quality over time.
- News-event features joined to prices (the `events` table exists but is empty).
- Spark reading from PostgreSQL through its JDBC source, and deployment to the course's k3s cluster.
- A faster model path: a GPU endpoint or a larger hosted model.

**Industry reviewer feedback from the showcase**

Reviewers were positive about the integration of market data, news and terminology, the use of source retrieval, weighting and vector search, the governance and guardrails built into the AI workflow and their evaluation, and the historical trends and explanations. Their recommendations for next steps are listed below. We have not yet planned or made changes in response; they are the starting list for future work. Full text: [docs/showcase-feedback.md](docs/showcase-feedback.md).

1. Clarify the target audience, the core problem, and how the product differs from existing financial research platforms and general-purpose AI assistants.
2. Establish clear boundaries between financial education, investment research, and personalized investment advice.
3. Evaluate whether the application actually improves financial understanding among beginner investors.
4. Strengthen governance testing against more challenging scenarios.
5. Consider using a user's financial literacy, goals, and risk appetite to tailor the educational content.
6. Provide historical economic and regulatory context that explains why past market performance may not predict future outcomes.
7. Improve navigation and explore expanding into other investment categories.

## 8. Team Contributions

| Member | Main contributions |
|---|---|
| Josh Marsico | Ingestion layer (providers, raw archive, cache, replay); the `/ask` orchestrator and answer cache; Spark risk-profile clustering and its API; integration of all feature branches; demo setup script and documentation |
| Himaja Goda | Initial project scaffold; RAG governance package (intent classifier, advice guardrails, citation validator, source registry, SEC glossary) and policy; Spark Bronze/Silver/Gold jobs and the classification models; citation-repair retry |
| Jayden Parsons | UI/UX: stock dashboard and company overview in React; local embeddings and pgvector semantic search; financial ontology and hybrid search; Spark SQL gold-layer function and its tests |
| Michael Simms | UI/UX |

Each member's work is visible in the commit history and pull requests. Sprint reports are in [docs/](docs/).

## Repository guide

| Location | Contents |
|---|---|
| `README.md` | This document |
| [docs/](docs/) | Architecture and data-flow diagrams, database schema, evaluation detail, sprint documentation, developer guide |
| [presentation/](presentation/) | Final showcase poster (PDF and slides) |
| `backend/`, `frontend/`, `spark/`, `app.py` | Source code |
| `docker-compose.yml`, `*/Dockerfile`, `scripts/`, `.env.example` | Deployment files |
