import { useEffect, useState } from 'react'
import { localRequest } from './local-journal'
import './styles.css'

export interface MammothWalletSliceProps {
  apiBase?: string
}

interface Eligibility {
  eligible: boolean
  reference: string | null
}

interface ChainSlot {
  chain: string
  status: string
  address: string | null
  chainId: number | null
}

interface WalletView {
  walletSet: {
    id: string
    customerId: string
    eligibilityReference: string
    slots: ChainSlot[]
  }
  funding: Array<{
    id: string
    bankReference: string
    asset: string
    assetContract: string
    amount: string
    status: 'pending' | 'usable'
  }>
  quotes: Array<{
    id: string
    sellAmount: string
    buyAsset: string
    signAttempt: { id: string; status: string; signature: string | null } | null
  }>
  usable: string
  reserved: string
  chainId: number
  usdcContract: string
}

interface ExportRecord {
  date: string
  objectKey: string
  digest: string
}

async function sendJson<T>(apiBase: string, path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  if (!apiBase) return localRequest<T>(path, method, body)
  const response = await fetch(`${apiBase}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = (await response.json().catch(() => ({}))) as { message?: string }
  if (!response.ok) throw new Error(payload.message ?? response.statusText)
  return payload as T
}

export function MammothWalletSlice({ apiBase = '' }: MammothWalletSliceProps) {
  const [customerId, setCustomerId] = useState('ada')
  const [eligibility, setEligibility] = useState<Eligibility | null>(null)
  const [walletId, setWalletId] = useState<string | null>(null)
  const [view, setView] = useState<WalletView | null>(null)
  const [exports, setExports] = useState<ExportRecord[]>([])
  const [bankReference, setBankReference] = useState('bank-1001')
  const [amount, setAmount] = useState('100.000000')
  const [sellAmount, setSellAmount] = useState('10.000000')
  const [buyAsset, setBuyAsset] = useState('WETH')
  const [devResult, setDevResult] = useState<'signed' | 'unclear'>('signed')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!walletId) return
    let stop = false
    const tick = async () => {
      try {
        const [nextView, nextExports] = await Promise.all([
          sendJson<WalletView>(apiBase, `/v1/wallet-sets/${walletId}`, 'GET'),
          sendJson<ExportRecord[]>(apiBase, '/v1/exports', 'GET'),
        ])
        if (!stop) {
          setView(nextView)
          setExports(nextExports)
        }
      } catch (caught) {
        if (!stop) setError(caught instanceof Error ? caught.message : 'The wallet could not be loaded.')
      }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 2000)
    return () => {
      stop = true
      window.clearInterval(timer)
    }
  }, [apiBase, walletId])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The request failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <header className="heading">
        <p className="eyebrow">Bank embed</p>
        <h1>Mammoth wallet</h1>
        <p className="lede">Base USDC. Solana and Bitcoin stay empty until a later slice.</p>
      </header>

      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          void run(async () => {
            const decision = await sendJson<Eligibility>(apiBase, '/v1/eligibility', 'POST', { customerId })
            setEligibility(decision)
            setNotice(decision.eligible ? 'Eligible. The bank check is not a signature.' : 'Not eligible. No wallet set was created.')
          })
        }}
      >
        <label>
          Customer
          <input
            value={customerId}
            onChange={(event) => {
              setCustomerId(event.target.value)
              setEligibility(null)
              setWalletId(null)
              setView(null)
            }}
            autoComplete="off"
          />
        </label>
        <button type="submit" disabled={busy || customerId.length === 0}>
          Check eligibility
        </button>
        {eligibility ? (
          <p className={eligibility.eligible ? 'status usable' : 'status unclear'}>
            {eligibility.eligible ? `Eligible ${eligibility.reference}` : 'Ineligible'}
          </p>
        ) : null}
        <button
          type="button"
          disabled={busy || !eligibility?.eligible}
          onClick={() =>
            void run(async () => {
              const wallet = await sendJson<{ id: string }>(apiBase, '/v1/wallet-sets', 'POST', { customerId })
              setWalletId(wallet.id)
              setNotice('Wallet set created with an EVM address. Solana and Bitcoin are unprovisioned.')
            })
          }
        >
          Create wallet set
        </button>
      </form>

      {view ? (
        <>
          <section className="block">
            <h2>Wallet slots</h2>
            <p className="meta">
              Chain {view.chainId} · USDC {view.usdcContract}
            </p>
            <ul className="slots">
              {view.walletSet.slots.map((slot) => (
                <li key={slot.chain}>
                  <span>{slot.chain}</span>
                  <span className={slot.status === 'provisioned' ? 'status usable' : 'status empty'}>{slot.status}</span>
                  <code>{slot.address ?? 'Empty slot'}</code>
                </li>
              ))}
            </ul>
            <p className="meta">
              Usable {view.usable} USDC · Reserved {view.reserved} USDC
            </p>
          </section>

          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                await sendJson(apiBase, '/v1/funding-instructions', 'POST', {
                  walletSetId: view.walletSet.id,
                  bankReference,
                  amount,
                })
                setNotice('Funding is pending until a Circle receipt matches this reference.')
              })
            }}
          >
            <h2>Fund with USDC</h2>
            <label>
              Bank reference
              <input value={bankReference} onChange={(event) => setBankReference(event.target.value)} />
            </label>
            <label>
              Amount
              <input value={amount} onChange={(event) => setAmount(event.target.value)} />
            </label>
            <button type="submit" disabled={busy}>
              Record funding
            </button>
            <ul className="rows">
              {view.funding.map((row) => (
                <li key={row.id}>
                  <span>{row.bankReference}</span>
                  <span>{row.amount}</span>
                  <span className={row.status === 'usable' ? 'status usable' : 'status pending'}>{row.status}</span>
                </li>
              ))}
            </ul>
          </form>

          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                await sendJson(apiBase, '/v1/circle-receipts', 'POST', {
                  reference: bankReference,
                  asset: 'USDC',
                  amount,
                  receiptKey: `circle-${bankReference}-${Date.now()}`,
                })
                setNotice('Receipt recorded. A matching reference makes the USDC usable.')
              })
            }}
          >
            <h2>Circle receipt</h2>
            <p className="meta">Uses the bank reference and amount above. A mismatch leaves the balance pending.</p>
            <button type="submit" disabled={busy}>
              Submit mocked receipt
            </button>
          </form>

          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                const quote = await sendJson<{ id: string }>(apiBase, '/v1/swap-quotes', 'POST', {
                  walletSetId: view.walletSet.id,
                  sellAmount,
                  buyAsset,
                  devResult,
                })
                setNotice(`Quote ${quote.id} is ready to sign once.`)
              })
            }}
          >
            <h2>Same-chain swap</h2>
            <label>
              Sell USDC
              <input value={sellAmount} onChange={(event) => setSellAmount(event.target.value)} />
            </label>
            <label>
              Buy asset
              <input value={buyAsset} onChange={(event) => setBuyAsset(event.target.value)} />
            </label>
            <label>
              Dev signer result
              <select value={devResult} onChange={(event) => setDevResult(event.target.value === 'unclear' ? 'unclear' : 'signed')}>
                <option value="signed">signed</option>
                <option value="unclear">unclear</option>
              </select>
            </label>
            <button type="submit" disabled={busy}>
              Create quote
            </button>
            <ul className="rows">
              {view.quotes.map((quote) => (
                <li key={quote.id}>
                  <span>
                    {quote.sellAmount} to {quote.buyAsset}
                  </span>
                  {quote.signAttempt ? (
                    <span className={quote.signAttempt.status === 'signed' ? 'status usable' : 'status unclear'}>
                      {quote.signAttempt.status}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const attempt = await sendJson<{ id: string; status: string }>(
                            apiBase,
                            `/v1/swap-quotes/${quote.id}/sign`,
                            'POST',
                            {},
                          )
                          setNotice(
                            attempt.status === 'pending_unclear'
                              ? 'The result is unclear. It stays pending and will not be sent again.'
                              : 'Signed once.',
                          )
                        })
                      }
                    >
                      Sign once
                    </button>
                  )}
                  {quote.signAttempt ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await sendJson(apiBase, `/v1/swap-quotes/${quote.id}/sign`, 'POST', {})
                          setNotice('This quote was not sent again.')
                        })
                      }
                    >
                      Sign again
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </form>
        </>
      ) : null}

      <section className="block">
        <h2>Daily export</h2>
        <p className="meta">The daily file includes pending rows. This screen lists exports when an API is connected.</p>
        {exports.length === 0 ? <p className="meta">No export yet.</p> : null}
        <ul className="rows">
          {exports.map((row) => (
            <li key={row.date}>
              <span>{row.date}</span>
              <code>{row.objectKey}</code>
            </li>
          ))}
        </ul>
      </section>

      {notice ? <p className="notice">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  )
}
