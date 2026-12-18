const BASE_CHAIN_ID = 8453
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'

export class ApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

interface Slot {
  chain: 'EVM' | 'SOLANA' | 'BITCOIN'
  status: 'provisioned' | 'unprovisioned'
  address: string | null
  chainId: number | null
}

interface WalletSet {
  id: string
  customerId: string
  eligibilityReference: string
  slots: Slot[]
}

interface Funding {
  id: string
  walletSetId: string
  bankReference: string
  asset: string
  assetContract: string
  amount: string
  status: 'pending' | 'usable'
}

interface Receipt {
  id: string
  receiptKey: string
  reference: string
  asset: string
  amount: string
  matchedFundingId: string | null
}

interface Quote {
  id: string
  walletSetId: string
  sellAmount: string
  buyAsset: string
  devResult: 'signed' | 'unclear'
}

interface SignAttempt {
  id: string
  quoteId: string
  status: 'pending_unclear' | 'signed'
  signature: string | null
}

const wallets = new Map<string, WalletSet>()
const walletsByCustomer = new Map<string, string>()
const funding = new Map<string, Funding>()
const receipts: Receipt[] = []
const quotes = new Map<string, Quote>()
const attempts = new Map<string, SignAttempt>()

function id(): string {
  return crypto.randomUUID()
}

function addressFor(customerId: string): string {
  let hash = 0
  for (const char of customerId) hash = (hash * 33 + char.charCodeAt(0)) >>> 0
  const hex = hash.toString(16).padStart(8, '0')
  return `0x${hex.repeat(5)}`
}

function units(amount: string): bigint {
  const match = /^(?:0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(amount.trim())
  if (!match) throw new ApiError('Amount must be a positive USDC value with at most 6 decimal places.')
  const whole = amount.trim().split('.')[0] ?? '0'
  const fraction = (match[1] ?? '').padEnd(6, '0')
  const value = BigInt(whole) * 1_000_000n + BigInt(fraction)
  if (value <= 0n) throw new ApiError('Amount must be a positive USDC value with at most 6 decimal places.')
  return value
}

function canonical(amount: string): string {
  const value = units(amount)
  const whole = value / 1_000_000n
  const fraction = (value % 1_000_000n).toString().padStart(6, '0')
  return `${whole.toString()}.${fraction}`
}

function usableUnits(walletSetId: string): bigint {
  let total = 0n
  for (const row of funding.values()) {
    if (row.walletSetId === walletSetId && row.status === 'usable') total += units(row.amount)
  }
  return total
}

function reservedUnits(walletSetId: string): bigint {
  let total = 0n
  for (const row of quotes.values()) {
    if (row.walletSetId === walletSetId) total += units(row.sellAmount)
  }
  return total
}

function formatUnits(value: bigint): string {
  const whole = value / 1_000_000n
  const fraction = (value % 1_000_000n).toString().padStart(6, '0')
  return `${whole.toString()}.${fraction}`
}

function matchReceipts(): void {
  for (const receipt of receipts) {
    if (receipt.matchedFundingId) continue
    const instruction = [...funding.values()].find((row) => row.bankReference === receipt.reference)
    if (!instruction || instruction.status !== 'pending') continue
    if (receipt.asset !== 'USDC') continue
    try {
      if (canonical(receipt.amount) !== instruction.amount) continue
    } catch {
      continue
    }
    instruction.status = 'usable'
    receipt.matchedFundingId = instruction.id
  }
}

function walletView(walletSetId: string) {
  const walletSet = wallets.get(walletSetId)
  if (!walletSet) throw new ApiError('Wallet set was not found.')
  return {
    walletSet,
    funding: [...funding.values()].filter((row) => row.walletSetId === walletSetId),
    quotes: [...quotes.values()]
      .filter((row) => row.walletSetId === walletSetId)
      .map((quote) => ({
        ...quote,
        signAttempt: attempts.get(quote.id) ?? null,
      })),
    usable: formatUnits(usableUnits(walletSetId)),
    reserved: formatUnits(reservedUnits(walletSetId)),
    chainId: BASE_CHAIN_ID,
    usdcContract: BASE_USDC,
  }
}

export async function localRequest<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}

  if (method === 'POST' && path === '/v1/eligibility') {
    const customerId = String(record.customerId ?? '')
    if (!customerId || customerId.startsWith('denied-')) return { eligible: false, reference: null } as T
    return { eligible: true, reference: `elig_${customerId}` } as T
  }

  if (method === 'POST' && path === '/v1/wallet-sets') {
    const customerId = String(record.customerId ?? '')
    if (!customerId || customerId.startsWith('denied-')) {
      throw new ApiError('Bank eligibility check did not pass.')
    }
    const existingId = walletsByCustomer.get(customerId)
    if (existingId) return wallets.get(existingId) as T
    const wallet: WalletSet = {
      id: id(),
      customerId,
      eligibilityReference: `elig_${customerId}`,
      slots: [
        { chain: 'EVM', status: 'provisioned', address: addressFor(customerId), chainId: BASE_CHAIN_ID },
        { chain: 'SOLANA', status: 'unprovisioned', address: null, chainId: null },
        { chain: 'BITCOIN', status: 'unprovisioned', address: null, chainId: null },
      ],
    }
    wallets.set(wallet.id, wallet)
    walletsByCustomer.set(customerId, wallet.id)
    return wallet as T
  }

  const walletMatch = /^\/v1\/wallet-sets\/([^/]+)$/.exec(path)
  if (method === 'GET' && walletMatch?.[1]) return walletView(walletMatch[1]) as T

  if (method === 'POST' && path === '/v1/funding-instructions') {
    const walletSetId = String(record.walletSetId ?? '')
    const bankReference = String(record.bankReference ?? '')
    if (!wallets.has(walletSetId)) throw new ApiError('Wallet set was not found.')
    if ([...funding.values()].some((row) => row.bankReference === bankReference)) {
      throw new ApiError('A funding instruction with this bank reference already exists.')
    }
    const row: Funding = {
      id: id(),
      walletSetId,
      bankReference,
      asset: 'USDC',
      assetContract: BASE_USDC,
      amount: canonical(String(record.amount ?? '')),
      status: 'pending',
    }
    funding.set(row.id, row)
    return row as T
  }

  if (method === 'POST' && path === '/v1/circle-receipts') {
    const receipt: Receipt = {
      id: id(),
      receiptKey: String(record.receiptKey ?? id()),
      reference: String(record.reference ?? ''),
      asset: String(record.asset ?? ''),
      amount: String(record.amount ?? ''),
      matchedFundingId: null,
    }
    receipts.push(receipt)
    matchReceipts()
    return receipt as T
  }

  if (method === 'POST' && path === '/v1/swap-quotes') {
    const walletSetId = String(record.walletSetId ?? '')
    if (!wallets.has(walletSetId)) throw new ApiError('Wallet set was not found.')
    const sellAmount = canonical(String(record.sellAmount ?? ''))
    if (usableUnits(walletSetId) < reservedUnits(walletSetId) + units(sellAmount)) {
      throw new ApiError('Usable USDC does not cover this quote. Pending funding cannot be spent.')
    }
    const quote: Quote = {
      id: id(),
      walletSetId,
      sellAmount,
      buyAsset: String(record.buyAsset ?? ''),
      devResult: record.devResult === 'unclear' ? 'unclear' : 'signed',
    }
    quotes.set(quote.id, quote)
    return quote as T
  }

  const signMatch = /^\/v1\/swap-quotes\/([^/]+)\/sign$/.exec(path)
  if (method === 'POST' && signMatch?.[1]) {
    const quote = quotes.get(signMatch[1])
    if (!quote) throw new ApiError('Swap quote was not found.')
    const existing = attempts.get(quote.id)
    if (existing) return existing as T
    const attempt: SignAttempt = {
      id: id(),
      quoteId: quote.id,
      status: quote.devResult === 'unclear' ? 'pending_unclear' : 'signed',
      signature: quote.devResult === 'unclear' ? null : `0x${quote.id.replaceAll('-', '')}`,
    }
    attempts.set(quote.id, attempt)
    return attempt as T
  }

  if (method === 'GET' && path === '/v1/exports') return [] as T

  throw new ApiError('Unknown wallet request.')
}
