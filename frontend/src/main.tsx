import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'
import CompanyOverview, { LearnPanel } from './CompanyOverview'
import AskPanel from './AskPanel'
import RiskProfile from './RiskProfile'
import PriceChart from './PriceChart'

type PriceBar = {
  symbol: string
  bar_date: string
  open: number | string
  high: number | string
  low: number | string
  close: number | string
  volume: number | string
}

async function apiRequest(path: string, method = 'GET') {
  const response = await fetch(`/api${path}`, {
    method,
    signal: AbortSignal.timeout(90000),
  })

  const data = await response.json()

  if (!response.ok) {
    const detail = data.detail
    throw new Error(
      typeof detail === 'string'
        ? detail
        : `Request failed (${response.status}): ${JSON.stringify(detail)}`
    )
  }

  return data
}

function App() {
  const [symbol, setSymbol] = useState('NVDA')
  const [loadedSymbol, setLoadedSymbol] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [prices, setPrices] = useState<PriceBar[]>([])

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const ticker = symbol.trim().toUpperCase()
    if (!ticker || loading) return

    setLoading(true)
    setPrices([])
    setLoadedSymbol('')
    setMessage(`Fetching prices for ${ticker}...`)

    try {
      const result = await apiRequest(
        `/ingest/prices/${encodeURIComponent(ticker)}`,
        'POST'
      )

      setMessage(`Reading saved prices for ${ticker}...`)

      const data = await apiRequest(
        `/price-bars?symbol=${encodeURIComponent(ticker)}&limit=20`
      )

      setPrices(data.items)
      setLoadedSymbol(ticker)

      if (data.items.length === 0) {
        setMessage(`No saved prices were returned for ${ticker}.`)
      } else {
        const source =
          result.source === 'cache'
            ? 'Reused a cached provider response.'
            : 'Fetched data from the provider.'

        setMessage(
          `${source} Showing ${data.items.length} saved price records for ${ticker}.`
        )
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? `Could not load prices: ${error.message}`
          : 'Could not load prices. Please try again.'
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">FL</span>
            <span className="brand-text">
              <strong>Financial Literacy Service</strong>
              <span>Cited, governed answers for beginner investors</span>
            </span>
          </div>
          <nav>
            <span className="pill">Educational use · not investment advice</span>
            <a href="http://localhost:8000/docs">API docs</a>
          </nav>
        </div>
      </header>

      <main className="shell">
        <section className="card search-card">
          <div>
            <h1>Explore a stock</h1>
            <p className="lede">
              Load stored price history, company facts and a historical risk profile, then ask a question in plain
              English below.
            </p>
          </div>

          <form className="ticker-form" onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="symbol">Stock ticker</label>
              <input
                id="symbol"
                value={symbol}
                onChange={(event) => setSymbol(event.target.value)}
                placeholder="Example: NVDA"
                maxLength={15}
                required
                disabled={loading}
              />
            </div>
            <button type="submit" disabled={loading}>
              {loading ? 'Loading...' : 'Load prices'}
            </button>
          </form>

          {message && (
            <p role="status" className="status">
              {message}
            </p>
          )}
        </section>

        {loadedSymbol && prices.length > 0 && (
          <section className="card">
            <PriceChart key={loadedSymbol} symbol={loadedSymbol} />

            <details className="price-table">
              <summary>Show the last {prices.length} daily bars as a table</summary>
              <div className="table-wrap">
                <table className="data-table">
                  <caption>Recent daily prices for {loadedSymbol}</caption>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Open</th>
                      <th>High</th>
                      <th>Low</th>
                      <th>Close</th>
                      <th>Volume</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prices.map((bar) => (
                      <tr key={`${bar.symbol}-${bar.bar_date}`}>
                        <td>{bar.bar_date}</td>
                        <td>{Number(bar.open).toFixed(2)}</td>
                        <td>{Number(bar.high).toFixed(2)}</td>
                        <td>{Number(bar.low).toFixed(2)}</td>
                        <td>{Number(bar.close).toFixed(2)}</td>
                        <td>{Number(bar.volume).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        )}

        {loadedSymbol && (
          <div className="insights">
            <RiskProfile symbol={loadedSymbol} />
            <CompanyOverview key={loadedSymbol} symbol={loadedSymbol} />
          </div>
        )}

        {loadedSymbol && <LearnPanel />}

        <AskPanel />

        <p className="footer">
          Team 5 · Databases and Cloud for AI · UNC Charlotte. Past prices and risk profiles describe what happened; they
          are not a forecast or a recommendation.
        </p>
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)