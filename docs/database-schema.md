# Database schema

PostgreSQL 16 with the `pgvector` extension. The schema is created by `backend/sql/init.sql` on a fresh volume; `backend/sql/migrations/` holds idempotent scripts that bring an older volume up to date (`scripts/demo-setup.sh` applies all of them on every run).

## Diagram

```mermaid
erDiagram
    raw_payloads {
        bigserial id PK
        varchar provider "yfinance, tavily, alpha_vantage"
        varchar endpoint
        jsonb params
        text cache_key
        jsonb payload "the raw API response"
        varchar status "ok, error, rate_limited, premium"
        timestamptz fetched_at
    }
    ticker_metadata {
        varchar symbol PK
        text company_name
        text sector
        text industry
        text exchange
        bigint market_cap
        text business_summary
        text provider
    }
    price_bars {
        varchar symbol PK
        date bar_date PK
        numeric open
        numeric high
        numeric low
        numeric close
        numeric adjusted_close
        bigint volume
        varchar provider
    }
    search_results {
        bigserial id PK
        text title
        text url
        text normalized_url UK
        text content
        text source_domain
        numeric score
        timestamptz published_at
        text query_text
    }
    document_chunks {
        bigserial id PK
        text source_url
        text title
        text chunk_text
        int chunk_index
        jsonb metadata "holds search_result_id"
        vector embedding "384 dimensions"
    }
    financial_concepts {
        bigserial id PK
        varchar name UK
        text description
        varchar category
    }
    concept_relationships {
        bigserial id PK
        bigint source_concept_id FK
        bigint target_concept_id FK
        varchar relationship_type
    }
    risk_profiles {
        text symbol PK
        date quarter_start PK
        text risk_profile
        int profile_rank
        float annualized_volatility
        float max_drawdown
        float beta_vs_benchmark
        text data_split "train or test"
    }
    gold_symbol_metrics {
        text symbol PK
        bigint observations
        float avg_daily_return_pct
        float annualized_volatility_pct
        float max_drawdown_pct
    }

    raw_payloads ||..o{ price_bars : "normalized into"
    raw_payloads ||..o{ ticker_metadata : "normalized into"
    raw_payloads ||..o{ search_results : "normalized into"
    ticker_metadata ||..o{ price_bars : "same symbol"
    search_results ||--o{ document_chunks : "chunked and embedded"
    financial_concepts ||--o{ concept_relationships : "source or target"
    price_bars ||..o{ risk_profiles : "Spark Gold and KMeans"
    price_bars ||..o{ gold_symbol_metrics : "Spark Gold"
```

Solid lines are foreign keys or stored references. Dotted lines are logical links and derivations performed by code (normalization or Spark).

## Tables

| Table | Layer | Key | Purpose |
|---|---|---|---|
| `raw_payloads` | Bronze | `id` | Every external API response, including failures, as JSONB. Normalization reads from here, so API quota is spent once and tables can be rebuilt with `python -m app.ingestion replay`. Also counts calls for the Alpha Vantage budget guard. |
| `ticker_metadata` | Silver | `symbol` | Company name, sector, industry, exchange, market cap, summary. |
| `price_bars` | Silver | `(symbol, bar_date)` | Daily open, high, low, close, adjusted close, volume. `CHECK` constraints reject negative values and `high < low`. Loads are upserts. |
| `search_results` | Silver | `id`, unique `normalized_url` | News and web results. Tracking parameters are stripped from the URL before the uniqueness check. |
| `document_chunks` | Serving | `id`, unique `(source_url, chunk_index)` | Article text with a 384-dimension embedding from `all-MiniLM-L6-v2`. Searched by cosine distance. |
| `financial_concepts`, `concept_relationships` | Serving | `id` | 25 concepts and 24 typed relationships used to expand a search query. |
| `risk_profiles` | Gold | `(symbol, quarter_start)` | One row per stock per quarter: KMeans group, volatility, drawdown, beta, and the model's silhouette scores. Replaced on each Spark run. |
| `gold_symbol_metrics` | Gold | `symbol` | Per-stock history summary from the Spark gold job. |
| `events` | Planned | `id` | Dated news events with window returns. The table exists; the job that fills it is not built. |
| `user_profiles`, `search_history` | Application | `id` | Non-sensitive preferences (unused) and a log of questions asked. No credentials, account numbers, or holdings are stored. |

## Design decisions

- **One database for relational, JSON, and vector data.** A retrieved chunk can be joined to its article row for publisher and dates, which the governance layer needs for citations.
- **Idempotent loads.** Natural keys plus `ON CONFLICT` upserts mean any ingestion or Spark job can be re-run safely.
- **Raw before clean.** Archiving the response before normalizing it separates "what the provider said" from "how we interpreted it".
- **Vector size follows the model.** The column is `vector(384)` to match the local embedding model; `migrations/003_document_chunks_384.sql` converts databases created with the earlier 1536 placeholder.

## Outside PostgreSQL

- **Redis:** `/ask` answers keyed by normalized question, model, and `top_k`. Entries expire after a day except the committed demo answers.
- **Parquet (Spark volume):** `bronze/raw_payloads`, `silver/price_bars`, `silver/ticker_metadata`, `gold/price_features`, `gold/risk_profile_features`, plus saved models and predictions.
