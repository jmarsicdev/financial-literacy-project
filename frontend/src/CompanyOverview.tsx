import { useEffect, useState } from 'react'

type Company = {
  symbol: string
  company_name: string | null
  sector: string | null
  industry: string | null
  exchange: string | null
  business_summary: string | null
  provider: string
}

const definitions = [
  ['Stock', 'A share of ownership in a company.'],
  ['Open', 'The price at the start of a trading session.'],
  ['Close', 'The price at the end of a trading session.'],
  ['High and low', 'The highest and lowest prices during that session.'],
  ['Volume', 'The number of shares traded during that session.'],
]

async function requestCompany(path: string, method = 'GET') {
  const response = await fetch(`/api${path}`, {
    method,
    signal: AbortSignal.timeout(90000),
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(
      typeof data.detail === 'string'
        ? data.detail
        : 'Company information could not be loaded. Please try again.'
    )
  }

  return data
}

export default function CompanyOverview({ symbol }: { symbol: string }) {
  const [company, setCompany] = useState<Company | null>(null)
  const [message, setMessage] = useState('Loading company information...')

  useEffect(() => {
    let cancelled = false
    const ticker = encodeURIComponent(symbol)
    setCompany(null)
    setMessage('Loading company information...')

    requestCompany(`/ingest/metadata/${ticker}`, 'POST')
      .then(() => requestCompany(`/ticker-metadata/${ticker}`))
      .then((details: Company) => {
        if (cancelled) return
        setCompany(details)
        setMessage('')
      })
      .catch((error) => {
        if (!cancelled) setMessage(error instanceof Error ? error.message : 'Could not load company information.')
      })

    return () => {
      cancelled = true
    }
  }, [symbol])

  return (
    <section className="company-panel">
      <span className="eyebrow">The business behind the ticker</span>
      <h2>Meet the company</h2>

      {message && (
        <p role="status" className="note">
          {message}
        </p>
      )}

      {company && (
        <div>
          <h3>{company.company_name || company.symbol}</h3>

          <dl className="company-facts">
            <div>
              <dt>Ticker</dt>
              <dd>{company.symbol}</dd>
            </div>
            <div>
              <dt>Exchange</dt>
              <dd>{company.exchange || 'Not provided'}</dd>
            </div>
            <div>
              <dt>Sector</dt>
              <dd>{company.sector || 'Not provided'}</dd>
            </div>
            <div>
              <dt>Industry</dt>
              <dd>{company.industry || 'Not provided'}</dd>
            </div>
          </dl>

          {company.business_summary && (
            <details>
              <summary>What does this company do?</summary>
              <p>{company.business_summary}</p>
            </details>
          )}

          <p className="note" style={{ marginTop: 12, marginBottom: 0 }}>
            Company data provider: {company.provider}
          </p>
        </div>
      )}
    </section>
  )
}

export function LearnPanel() {
  return (
    <section className="learning-panel">
      <span className="eyebrow">Learn as you explore</span>
      <h2>Understand these numbers</h2>

      <dl className="term-list">
        {definitions.map(([term, explanation]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{explanation}</dd>
          </div>
        ))}
      </dl>

      <p>
        <strong>Try it:</strong> Hover the last point on the chart, or open the table below it. Did the stock close
        above or below its opening price?
      </p>
    </section>
  )
}
