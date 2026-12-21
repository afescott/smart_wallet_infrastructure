import { useEffect, useMemo, useState } from 'react'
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

type Group = 'home' | 'wallet' | 'funding' | 'integration'
type WalletStep = 'intro' | 'name' | 'secure' | 'backup' | 'creating' | 'ready' | 'denied'
type FundStep = 'add' | 'amount' | 'review' | 'pending' | 'received'
type HomeStep = 'home' | 'swap' | 'review' | 'pending' | 'done'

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

function pendingTotal(view: WalletView | null): string {
  if (!view) return '0.000000'
  const total = view.funding
    .filter((row) => row.status === 'pending')
    .reduce((sum, row) => sum + Number(row.amount), 0)
  return total.toFixed(6)
}

export function MammothWalletSlice({ apiBase = '' }: MammothWalletSliceProps) {
  const [group, setGroup] = useState<Group>('wallet')
  const [walletStep, setWalletStep] = useState<WalletStep>('intro')
  const [fundStep, setFundStep] = useState<FundStep>('add')
  const [homeStep, setHomeStep] = useState<HomeStep>('home')
  const [customerId, setCustomerId] = useState('ada')
  const [walletName, setWalletName] = useState('Main wallet')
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
  const [lastQuoteId, setLastQuoteId] = useState<string | null>(null)

  const pending = useMemo(() => pendingTotal(view), [view])
  const latestFunding = view?.funding.at(-1) ?? null
  const latestQuote = view?.quotes.at(-1) ?? null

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
          if (nextView.funding.some((row) => row.status === 'usable') && fundStep === 'pending') {
            setFundStep('received')
          }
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
  }, [apiBase, walletId, fundStep])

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

  function openGroup(next: Group) {
    setGroup(next)
    setNotice(null)
    setError(null)
    if (next === 'home') setHomeStep('home')
    if (next === 'funding' && fundStep !== 'pending' && fundStep !== 'received') setFundStep('add')
  }

  async function startWallet() {
    await run(async () => {
      const decision = await sendJson<Eligibility>(apiBase, '/v1/eligibility', 'POST', { customerId })
      setEligibility(decision)
      if (!decision.eligible) {
        setWalletStep('denied')
        setNotice('This customer cannot open a wallet.')
        return
      }
      setWalletStep('name')
      setNotice('Eligible. The bank check is not a signature.')
    })
  }

  async function createWallet() {
    setWalletStep('creating')
    setBusy(true)
    setError(null)
    try {
      const wallet = await sendJson<{ id: string }>(apiBase, '/v1/wallet-sets', 'POST', { customerId })
      const nextView = await sendJson<WalletView>(apiBase, `/v1/wallet-sets/${wallet.id}`, 'GET')
      setWalletId(wallet.id)
      setView(nextView)
      setWalletStep('ready')
      setNotice('Wallet set created with an EVM address. Solana and Bitcoin are unprovisioned.')
    } catch (caught) {
      setWalletStep('backup')
      setError(caught instanceof Error ? caught.message : 'The request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function recordFunding() {
    if (!view) return
    await run(async () => {
      await sendJson(apiBase, '/v1/funding-instructions', 'POST', {
        walletSetId: view.walletSet.id,
        bankReference,
        amount,
      })
      const nextView = await sendJson<WalletView>(apiBase, `/v1/wallet-sets/${view.walletSet.id}`, 'GET')
      setView(nextView)
      setFundStep('pending')
      setNotice('Funding is pending until a Circle receipt matches this reference.')
    })
  }

  async function submitReceipt() {
    await run(async () => {
      await sendJson(apiBase, '/v1/circle-receipts', 'POST', {
        reference: bankReference,
        asset: 'USDC',
        amount,
        receiptKey: `circle-${bankReference}-${Date.now()}`,
      })
      if (walletId) {
        const nextView = await sendJson<WalletView>(apiBase, `/v1/wallet-sets/${walletId}`, 'GET')
        setView(nextView)
        if (nextView.funding.some((row) => row.status === 'usable')) setFundStep('received')
      }
      setNotice('Receipt recorded. A matching reference makes the USDC usable.')
    })
  }

  async function createAndSignQuote() {
    if (!view) return
    await run(async () => {
      const quote = await sendJson<{ id: string }>(apiBase, '/v1/swap-quotes', 'POST', {
        walletSetId: view.walletSet.id,
        sellAmount,
        buyAsset,
        devResult,
      })
      setLastQuoteId(quote.id)
      const attempt = await sendJson<{ id: string; status: string }>(apiBase, `/v1/swap-quotes/${quote.id}/sign`, 'POST', {})
      const nextView = await sendJson<WalletView>(apiBase, `/v1/wallet-sets/${view.walletSet.id}`, 'GET')
      setView(nextView)
      setHomeStep(attempt.status === 'signed' ? 'done' : 'pending')
      setNotice(
        attempt.status === 'pending_unclear'
          ? 'The result is unclear. It stays pending and will not be sent again.'
          : 'Signed once.',
      )
    })
  }

  async function signAgain() {
    const quoteId = lastQuoteId ?? latestQuote?.id
    if (!quoteId) return
    await run(async () => {
      await sendJson(apiBase, `/v1/swap-quotes/${quoteId}/sign`, 'POST', {})
      setNotice('This quote was not sent again.')
    })
  }

  return (
    <section className="phone">
      <header className="phone-top">
        <span>Mammoth</span>
        <span>{walletId ? customerId : 'Bank embed'}</span>
      </header>

      <div className="phone-body">
        {group === 'wallet' ? (
          <WalletScreens
            step={walletStep}
            customerId={customerId}
            walletName={walletName}
            eligibility={eligibility}
            view={view}
            busy={busy}
            onCustomerId={setCustomerId}
            onWalletName={setWalletName}
            onStart={() => void startWallet()}
            onName={() => setWalletStep('secure')}
            onSecure={() => setWalletStep('backup')}
            onCreate={() => void createWallet()}
            onAddFunds={() => {
              setFundStep('add')
              setGroup('funding')
            }}
            onHome={() => openGroup('home')}
            onRetry={() => {
              setWalletStep('intro')
              setEligibility(null)
            }}
          />
        ) : null}

        {group === 'home' ? (
          <HomeScreens
            step={homeStep}
            view={view}
            pending={pending}
            sellAmount={sellAmount}
            buyAsset={buyAsset}
            latestQuote={latestQuote}
            busy={busy}
            onSellAmount={setSellAmount}
            onBuyAsset={setBuyAsset}
            onSwap={() => setHomeStep('swap')}
            onReview={() => setHomeStep('review')}
            onConfirm={() => void createAndSignQuote()}
            onAddFunds={() => {
              setFundStep('add')
              setGroup('funding')
            }}
            onHome={() => setHomeStep('home')}
            onSignAgain={() => void signAgain()}
          />
        ) : null}

        {group === 'funding' ? (
          <FundingScreens
            step={fundStep}
            amount={amount}
            bankReference={bankReference}
            latestFunding={latestFunding}
            usable={view?.usable ?? '0.000000'}
            busy={busy}
            onAmount={setAmount}
            onReference={setBankReference}
            onContinue={() => setFundStep('amount')}
            onReview={() => setFundStep('review')}
            onConfirm={() => void recordFunding()}
            onReceipt={() => void submitReceipt()}
            onHome={() => openGroup('home')}
          />
        ) : null}

        {group === 'integration' ? (
          <IntegrationScreens
            customerId={customerId}
            eligibility={eligibility}
            view={view}
            exports={exports}
            bankReference={bankReference}
            amount={amount}
            devResult={devResult}
            latestQuote={latestQuote}
            busy={busy}
            onCustomerId={setCustomerId}
            onReference={setBankReference}
            onAmount={setAmount}
            onDevResult={setDevResult}
            onReceipt={() => void submitReceipt()}
            onSignAgain={() => void signAgain()}
          />
        ) : null}

        {notice ? <p className="notice">{notice}</p> : null}
        {error ? <p className="error">{error}</p> : null}
      </div>

      <nav className="phone-tabs">
        <button type="button" className={group === 'home' ? 'active' : ''} disabled={!walletId} onClick={() => openGroup('home')}>
          Home
        </button>
        <button type="button" className={group === 'wallet' ? 'active' : ''} onClick={() => openGroup('wallet')}>
          Wallet
        </button>
        <button type="button" className={group === 'funding' ? 'active' : ''} disabled={!walletId} onClick={() => openGroup('funding')}>
          Funding
        </button>
        <button type="button" className={group === 'integration' ? 'active' : ''} onClick={() => openGroup('integration')}>
          Bank
        </button>
      </nav>
    </section>
  )
}

function WalletScreens(props: {
  step: WalletStep
  customerId: string
  walletName: string
  eligibility: Eligibility | null
  view: WalletView | null
  busy: boolean
  onCustomerId: (value: string) => void
  onWalletName: (value: string) => void
  onStart: () => void
  onName: () => void
  onSecure: () => void
  onCreate: () => void
  onAddFunds: () => void
  onHome: () => void
  onRetry: () => void
}) {
  if (props.step === 'denied') {
    return (
      <article className="card center">
        <div className="mark bad">!</div>
        <p className="kicker">Wallet creation</p>
        <h1>Not eligible</h1>
        <p className="lede">No wallet set was created for this customer.</p>
        <button className="btn" type="button" onClick={props.onRetry}>
          Try another customer
        </button>
      </article>
    )
  }

  if (props.step === 'intro') {
    return (
      <article className="card">
        <p className="kicker">Your wallets</p>
        <h1>A wallet you control</h1>
        <p className="lede">Create a wallet for this bank customer. Solana and Bitcoin stay empty until a later slice.</p>
        <label>
          Customer
          <input value={props.customerId} onChange={(event) => props.onCustomerId(event.target.value)} autoComplete="off" />
        </label>
        <button className="btn" type="button" disabled={props.busy || props.customerId.length === 0} onClick={props.onStart}>
          Create wallet
        </button>
      </article>
    )
  }

  if (props.step === 'name') {
    return (
      <article className="card">
        <p className="kicker">Create wallet</p>
        <h1>Wallet name</h1>
        <label>
          Name
          <input value={props.walletName} onChange={(event) => props.onWalletName(event.target.value)} />
        </label>
        <button className="btn" type="button" disabled={props.walletName.trim().length === 0} onClick={props.onName}>
          Continue
        </button>
      </article>
    )
  }

  if (props.step === 'secure') {
    return (
      <article className="card">
        <p className="kicker">Secure your wallet</p>
        <h1>Bank check complete</h1>
        <ul className="rows">
          <li className="row">
            <span>Customer</span>
            <span>{props.customerId}</span>
          </li>
          <li className="row">
            <span>Eligibility</span>
            <span className="pill ok">{props.eligibility?.reference ?? 'Passed'}</span>
          </li>
        </ul>
        <p className="hint">The bank check is not a signature.</p>
        <button className="btn" type="button" onClick={props.onSecure}>
          Set up wallet
        </button>
      </article>
    )
  }

  if (props.step === 'backup') {
    return (
      <article className="card">
        <p className="kicker">Backup ready</p>
        <h1>Ready to create</h1>
        <ul className="rows">
          <li className="row">
            <span>Eligibility</span>
            <span className="pill ok">Complete</span>
          </li>
          <li className="row">
            <span>Wallet name</span>
            <span className="pill ok">Complete</span>
          </li>
          <li className="row">
            <span>Base EVM slot</span>
            <span className="pill ok">Ready</span>
          </li>
        </ul>
        <p className="hint">Your signing and recovery responsibilities stay with you.</p>
        <button className="btn" type="button" disabled={props.busy} onClick={props.onCreate}>
          Create wallet
        </button>
      </article>
    )
  }

  if (props.step === 'creating') {
    return (
      <article className="card center">
        <div className="spinner" />
        <p className="kicker">Main wallet</p>
        <h1>Creating wallet</h1>
        <p className="lede">Preparing your customer-controlled wallet.</p>
        <button className="btn" type="button" disabled>
          Creating
        </button>
      </article>
    )
  }

  return (
    <article className="card center">
      <div className="mark ok">✓</div>
      <p className="kicker">{props.walletName}</p>
      <h1>Wallet ready</h1>
      <p className="lede">You control signing and recovery.</p>
      <ul className="slots">
        {(props.view?.walletSet.slots ?? []).map((slot) => (
          <li key={slot.chain}>
            <span>{slot.chain}</span>
            <span className={slot.status === 'provisioned' ? 'pill ok' : 'pill muted'}>
              {slot.status === 'provisioned' ? 'On-chain' : 'Empty'}
            </span>
          </li>
        ))}
      </ul>
      {props.view?.walletSet.slots.find((slot) => slot.chain === 'EVM')?.address ? (
        <code>{props.view.walletSet.slots.find((slot) => slot.chain === 'EVM')?.address}</code>
      ) : null}
      <button className="btn" type="button" onClick={props.onAddFunds}>
        Add funds
      </button>
      <button className="btn secondary" type="button" onClick={props.onHome}>
        View wallet
      </button>
    </article>
  )
}

function HomeScreens(props: {
  step: HomeStep
  view: WalletView | null
  pending: string
  sellAmount: string
  buyAsset: string
  latestQuote: WalletView['quotes'][number] | null
  busy: boolean
  onSellAmount: (value: string) => void
  onBuyAsset: (value: string) => void
  onSwap: () => void
  onReview: () => void
  onConfirm: () => void
  onAddFunds: () => void
  onHome: () => void
  onSignAgain: () => void
}) {
  if (!props.view) {
    return (
      <article className="card">
        <p className="kicker">Your bank</p>
        <h1>Open a wallet first</h1>
        <p className="lede">Home appears after wallet creation.</p>
      </article>
    )
  }

  if (props.step === 'swap') {
    return (
      <article className="card">
        <p className="kicker">Swap USDC</p>
        <h1>Enter amount</h1>
        <p className="hero-balance">{props.sellAmount}</p>
        <p className="meta">From usable {props.view.usable} USDC</p>
        <label>
          Sell USDC
          <input value={props.sellAmount} onChange={(event) => props.onSellAmount(event.target.value)} />
        </label>
        <label>
          Buy asset
          <input value={props.buyAsset} onChange={(event) => props.onBuyAsset(event.target.value)} />
        </label>
        <div className="chips">
          {['5.000000', '10.000000', '25.000000'].map((value) => (
            <button key={value} type="button" className={props.sellAmount === value ? 'active' : ''} onClick={() => props.onSellAmount(value)}>
              {value.replace('.000000', '')}
            </button>
          ))}
        </div>
        <button className="btn" type="button" onClick={props.onReview}>
          Review swap
        </button>
      </article>
    )
  }

  if (props.step === 'review') {
    return (
      <article className="card">
        <p className="kicker">Review swap</p>
        <h1>Confirm once</h1>
        <ul className="rows">
          <li className="row">
            <span>Spend</span>
            <span>{props.sellAmount} USDC</span>
          </li>
          <li className="row">
            <span>Buy</span>
            <span>{props.buyAsset}</span>
          </li>
          <li className="row">
            <span>Chain</span>
            <span>Base {props.view.chainId}</span>
          </li>
        </ul>
        <p className="hint">The quote is signed at most once.</p>
        <button className="btn" type="button" disabled={props.busy} onClick={props.onConfirm}>
          Confirm swap
        </button>
      </article>
    )
  }

  if (props.step === 'pending') {
    return (
      <article className="card center">
        <div className="spinner" />
        <p className="kicker">Swapping USDC</p>
        <h1>Swap submitted</h1>
        <p className="lede">The result is unclear. It stays pending and will not be sent again.</p>
        <button className="btn" type="button" disabled>
          Processing
        </button>
        <button className="btn secondary" type="button" onClick={props.onSignAgain}>
          Sign again
        </button>
      </article>
    )
  }

  if (props.step === 'done') {
    return (
      <article className="card center">
        <div className="mark ok">✓</div>
        <p className="kicker">{props.buyAsset}</p>
        <h1>Swap completed</h1>
        <p className="lede">Your quote was signed once.</p>
        <ul className="rows">
          <li className="row">
            <span>Sold</span>
            <span>{props.latestQuote?.sellAmount ?? props.sellAmount} USDC</span>
          </li>
          <li className="row">
            <span>Status</span>
            <span className="pill ok">{props.latestQuote?.signAttempt?.status ?? 'signed'}</span>
          </li>
        </ul>
        <button className="btn secondary" type="button" onClick={props.onSignAgain}>
          Sign again
        </button>
        <button className="btn" type="button" onClick={props.onHome}>
          View wallet
        </button>
      </article>
    )
  }

  return (
    <article className="card">
      <p className="kicker">Your bank</p>
      <h1>What would you like to do?</h1>
      <p className="hero-balance">{props.view.usable} USDC</p>
      <p className="meta">
        Pending {props.pending} · Reserved {props.view.reserved}
      </p>
      <div className="actions">
        <button className="btn" type="button" onClick={props.onSwap}>
          Swap
        </button>
        <button className="btn secondary" type="button" onClick={props.onAddFunds}>
          Add funds
        </button>
      </div>
      <ul className="slots">
        {props.view.walletSet.slots.map((slot) => (
          <li key={slot.chain}>
            <span>{slot.chain}</span>
            <span className={slot.status === 'provisioned' ? 'pill ok' : 'pill muted'}>{slot.status}</span>
          </li>
        ))}
      </ul>
    </article>
  )
}

function FundingScreens(props: {
  step: FundStep
  amount: string
  bankReference: string
  latestFunding: WalletView['funding'][number] | null
  usable: string
  busy: boolean
  onAmount: (value: string) => void
  onReference: (value: string) => void
  onContinue: () => void
  onReview: () => void
  onConfirm: () => void
  onReceipt: () => void
  onHome: () => void
}) {
  if (props.step === 'add') {
    return (
      <article className="card">
        <p className="kicker">Add funds</p>
        <h1>Fund your wallet</h1>
        <ul className="rows">
          <li className="row">
            <span>From</span>
            <span>USD bank account</span>
          </li>
          <li className="row">
            <span>To</span>
            <span>Main wallet · USDC</span>
          </li>
        </ul>
        <button className="btn" type="button" onClick={props.onContinue}>
          Continue
        </button>
      </article>
    )
  }

  if (props.step === 'amount') {
    return (
      <article className="card">
        <p className="kicker">Fund your wallet</p>
        <h1>Enter amount</h1>
        <p className="hero-balance">{props.amount}</p>
        <label>
          Amount
          <input value={props.amount} onChange={(event) => props.onAmount(event.target.value)} />
        </label>
        <label>
          Bank reference
          <input value={props.bankReference} onChange={(event) => props.onReference(event.target.value)} />
        </label>
        <button className="btn" type="button" onClick={props.onReview}>
          Review funding
        </button>
      </article>
    )
  }

  if (props.step === 'review') {
    return (
      <article className="card">
        <p className="kicker">Review funding</p>
        <h1>Confirm transfer</h1>
        <ul className="rows">
          <li className="row">
            <span>From</span>
            <span>USD bank account</span>
          </li>
          <li className="row">
            <span>Route</span>
            <span>USD → USDC</span>
          </li>
          <li className="row">
            <span>To</span>
            <span>Main wallet</span>
          </li>
          <li className="row">
            <span>Debit amount</span>
            <span>{props.amount}</span>
          </li>
          <li className="row">
            <span>Reference</span>
            <span>{props.bankReference}</span>
          </li>
        </ul>
        <p className="hint">Review the quotes and fees and final receive amount before confirming.</p>
        <button className="btn" type="button" disabled={props.busy} onClick={props.onConfirm}>
          Confirm funding
        </button>
      </article>
    )
  }

  if (props.step === 'pending') {
    return (
      <article className="card center">
        <div className="spinner" />
        <p className="kicker">Funding your wallet</p>
        <h1>Transfer submitted</h1>
        <p className="lede">Waiting for confirmed wallet credit.</p>
        <ul className="rows">
          <li className="row">
            <span>Bank payment</span>
            <span className="pill ok">Submitted</span>
          </li>
          <li className="row">
            <span>Wallet receipt</span>
            <span className="pill wait">{props.latestFunding?.status ?? 'pending'}</span>
          </li>
        </ul>
        <button className="btn" type="button" disabled>
          Processing
        </button>
        <button className="btn secondary" type="button" disabled={props.busy} onClick={props.onReceipt}>
          Submit mocked receipt
        </button>
      </article>
    )
  }

  return (
    <article className="card center">
      <div className="mark ok">✓</div>
      <p className="kicker">Main wallet</p>
      <h1>Funds received</h1>
      <p className="lede">Your USDC wallet balance is updated.</p>
      <ul className="rows">
        <li className="row">
          <span>Funding route</span>
          <span>USD → USDC</span>
        </li>
        <li className="row">
          <span>Wallet receipt</span>
          <span className="pill ok">Confirmed</span>
        </li>
        <li className="row">
          <span>Wallet balance</span>
          <span>{props.usable} USDC</span>
        </li>
      </ul>
      <button className="btn secondary" type="button" onClick={props.onHome}>
        View wallet
      </button>
    </article>
  )
}

function IntegrationScreens(props: {
  customerId: string
  eligibility: Eligibility | null
  view: WalletView | null
  exports: ExportRecord[]
  bankReference: string
  amount: string
  devResult: 'signed' | 'unclear'
  latestQuote: WalletView['quotes'][number] | null
  busy: boolean
  onCustomerId: (value: string) => void
  onReference: (value: string) => void
  onAmount: (value: string) => void
  onDevResult: (value: 'signed' | 'unclear') => void
  onReceipt: () => void
  onSignAgain: () => void
}) {
  const modules = [
    { name: 'Eligibility', status: props.eligibility?.eligible ? 'Ready' : props.eligibility ? 'Blocked' : 'Waiting' },
    { name: 'Wallet', status: props.view ? 'Ready' : 'Waiting' },
    { name: 'Funding', status: props.view?.funding.length ? 'Ready' : 'Waiting' },
    { name: 'Circle', status: props.view?.funding.some((row) => row.status === 'usable') ? 'Ready' : 'Waiting' },
    { name: 'Sign once', status: props.latestQuote?.signAttempt ? 'Ready' : 'Waiting' },
    { name: 'Export', status: props.exports.length ? 'Ready' : 'Waiting' },
  ]

  return (
    <>
      <article className="card">
        <p className="kicker">Bank experience</p>
        <h1>Build your bank experience</h1>
        <p className="lede">Customer eligibility, wallet, funding, Circle, and sign-once stay in this embed.</p>
        <ul className="modules">
          {modules.map((module) => (
            <li key={module.name}>
              <span>{module.name}</span>
              <span className={module.status === 'Ready' ? 'pill ok' : module.status === 'Blocked' ? 'pill bad' : 'pill muted'}>{module.status}</span>
            </li>
          ))}
        </ul>
      </article>

      <article className="card">
        <p className="kicker">Demo controls</p>
        <h2>Circle and signing</h2>
        <label>
          Customer
          <input value={props.customerId} onChange={(event) => props.onCustomerId(event.target.value)} />
        </label>
        <label>
          Bank reference
          <input value={props.bankReference} onChange={(event) => props.onReference(event.target.value)} />
        </label>
        <label>
          Amount
          <input value={props.amount} onChange={(event) => props.onAmount(event.target.value)} />
        </label>
        <label>
          Dev signer result
          <select value={props.devResult} onChange={(event) => props.onDevResult(event.target.value === 'unclear' ? 'unclear' : 'signed')}>
            <option value="signed">signed</option>
            <option value="unclear">unclear</option>
          </select>
        </label>
        <button className="btn" type="button" disabled={props.busy || !props.view} onClick={props.onReceipt}>
          Submit mocked receipt
        </button>
        {props.latestQuote?.signAttempt ? (
          <button className="btn secondary" type="button" disabled={props.busy} onClick={props.onSignAgain}>
            Sign again
          </button>
        ) : null}
      </article>

      <article className="card">
        <p className="kicker">Daily export</p>
        <h2>Journal file</h2>
        <p className="meta">The daily file includes pending rows. This screen lists exports when an API is connected.</p>
        {props.exports.length === 0 ? <p className="meta">No export yet.</p> : null}
        <ul className="rows">
          {props.exports.map((row) => (
            <li className="row" key={row.date}>
              <span>{row.date}</span>
              <code>{row.objectKey}</code>
            </li>
          ))}
        </ul>
      </article>
    </>
  )
}
