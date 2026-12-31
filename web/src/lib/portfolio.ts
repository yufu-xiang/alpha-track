/**
 * 由交易紀錄推導持股與損益。規格 §6.1、§6.2。
 *
 * 存交易紀錄而非持股快照:持股快照寫起來簡單,但**算不出 XIRR** ——
 * 年化報酬需要知道每筆資金的投入時點。交易紀錄可推導出持股,反之不行。
 */
import type { CashFlow } from './xirr'
import { xirr } from './xirr'

export type TxType = 'buy' | 'sell' | 'dividend' | 'split' | 'deposit' | 'withdraw'

/**
 * 外部現金流(計劃書 PERF-01)。存入/提領是錢進出這個組合,買賣、配息、分割
 * 則是組合內部的事件 —— 只有前者才是「新增本金」。
 *
 * 欄位沿用 Transaction:code 固定為 CASH_CODE、shares 為 0、price 存金額。
 * 舊版資料沒有這兩種類型;沒有記錄存提款的帳本,績效改用「買進視為投入」估算並標示。
 */
export const CASH_CODE = 'CASH'

export function isExternalFlow(tx: { type: TxType }): boolean {
  return tx.type === 'deposit' || tx.type === 'withdraw'
}

export interface Transaction {
  id: string
  type: TxType
  code: string
  /** ISO 日期 */
  date: string
  /** 配息時為 0(金額直接記在 amount);分割時為 0 */
  shares: number
  /**
   * 每股價格;配息時為每股配息金額;**分割時為分割倍率**
   * (1:4 分割填 4,反分割 4:1 填 0.25)。
   */
  price: number
  fee: number
  tax: number
  /**
   * 配息專用:是否為系統推估值。規格 §6.4 —— 實際入帳會扣匯費與二代健保
   * 補充保費,與對帳單不符,所以推估值不可當成事實,必須標示且可覆寫。
   */
  estimated?: boolean
  /**
   * 外幣標的(代號為「市場:代號」)專用:price、fee、tax 的幣別與成交匯率
   * (每 1 單位外幣兌新台幣)。台股交易沒有這兩個欄位。換算見 lib/multiCurrency.ts。
   */
  currency?: string
  fxRate?: number
}

export interface Holding {
  code: string
  shares: number
  /** 移動平均成本(含買進手續費),與台灣券商對帳單口徑一致 */
  avgCost: number
  /** 該檔累計已實現損益 */
  realized: number
  /** 該檔累計已領配息 */
  dividends: number
}

export interface PositionAnalysis extends Holding {
  price: number | null
  marketValue: number | null
  costBasis: number
  unrealized: number | null
  returnRate: number | null
  weight: number | null
  targetWeight: number | null
  /** 正值代表需買進，負值代表需賣出；未設定目標或缺價格時為 null。 */
  rebalanceAmount: number | null
}

/**
 * 依時間順序重放交易,推出每一檔的持股與成本。
 *
 * 平均成本用**移動平均法**(規格 §6.2):賣出不改變平均成本,
 * 只減少股數並結算已實現損益 —— 這是台灣券商對帳單的口徑。
 * 若改用先進先出,同一批交易會得到不同的成本與損益數字。
 */
export function buildHoldings(txs: Transaction[]): Map<string, Holding> {
  const byCode = new Map<string, Holding>()
  const sorted = [...txs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  for (const tx of sorted) {
    // 存提款不是持股,不建立部位。
    if (isExternalFlow(tx)) continue
    const h = byCode.get(tx.code) ?? {
      code: tx.code, shares: 0, avgCost: 0, realized: 0, dividends: 0,
    }

    if (tx.type === 'buy') {
      // 買進手續費併入成本 —— 那是取得這些股份實際付出的錢
      const cost = h.avgCost * h.shares + tx.shares * tx.price + tx.fee
      h.shares += tx.shares
      h.avgCost = h.shares > 0 ? cost / h.shares : 0
    } else if (tx.type === 'sell') {
      // 賣超過持股數視為全部賣出,不產生負持股 ——
      // 資料輸入錯誤不該讓後面每一筆計算都跟著錯。
      const sold = Math.min(tx.shares, h.shares)
      h.realized += sold * tx.price - sold * h.avgCost - tx.fee - tx.tax
      h.shares -= sold
      if (h.shares === 0) h.avgCost = 0
    } else if (tx.type === 'split') {
      // 股票分割不是一筆交易 —— 沒有錢進出,只是同一筆資產被切成更多份。
      // 因此股數乘、平均成本除,總成本不變,已實現損益與已領配息都不動。
      //
      // 沒有這一項的話,分割前買進的紀錄會讓持股數停在舊值:
      // 0050 在 2025-06-11 做 1:4 分割,少了這筆的人市值會少算四分之三,
      // 而畫面上不會有任何異常 —— 那是最糟的錯法。
      if (tx.price > 0) {
        h.shares *= tx.price
        h.avgCost /= tx.price
      }
    } else {
      h.dividends += tx.shares * tx.price - tx.fee - tx.tax
    }
    byCode.set(tx.code, h)
  }
  return byCode
}

/**
 * 把交易紀錄轉成持倉層級的決策資訊。再平衡金額固定以「目前總市值」為基準，
 * 因此買進總額與賣出總額在目標合計 100% 時會互相抵銷，不假設額外投入現金。
 */
export function analyzePositions(
  txs: Transaction[],
  prices: Map<string, number>,
  targets: Record<string, number> = {},
): PositionAnalysis[] {
  const holdings = [...buildHoldings(txs).values()].filter((holding) => holding.shares > 0)
  const total = holdings.reduce((sum, holding) => {
    const price = prices.get(holding.code)
    return price === undefined ? sum : sum + holding.shares * price
  }, 0)

  return holdings.map((holding) => {
    const price = prices.get(holding.code) ?? null
    const marketValue = price === null ? null : holding.shares * price
    const costBasis = holding.shares * holding.avgCost
    const target = targets[holding.code]
    const targetWeight = typeof target === 'number' && Number.isFinite(target)
      ? Math.max(0, Math.min(1, target))
      : null
    return {
      ...holding,
      price,
      marketValue,
      costBasis,
      unrealized: marketValue === null ? null : marketValue - costBasis,
      returnRate: marketValue === null || costBasis <= 0
        ? null : (marketValue - costBasis) / costBasis,
      weight: marketValue === null || total <= 0 ? null : marketValue / total,
      targetWeight,
      rebalanceAmount: marketValue === null || targetWeight === null || total <= 0
        ? null : total * targetWeight - marketValue,
    }
  })
}

export interface PortfolioSummary {
  /** 目前持股的市值 */
  marketValue: number
  /**
   * 今日損益(規格 §6.6)。查不到當日報酬的持股不計入,並由 missingPrices
   * 一併回報 —— 靜默當成 0 會讓「今天沒動」與「不知道今天動多少」
   * 看起來一模一樣。全部查不到時為 null,不是 0。
   */
  todayChange: number | null
  /** 尚未回收的投入成本(持股數 × 平均成本) */
  costBasis: number
  unrealized: number
  realized: number
  dividends: number
  /** (市值 + 已實現 + 已領息 − 總投入) ÷ 總投入 */
  totalReturn: number | null
  xirr: number | null
}

/**
 * @param prices 目前價格。查不到的代號其市值以 0 計並回報,
 *               不靜默當成沒有持股 —— 那會讓總市值悄悄短少。
 */
export function summarize(
  txs: Transaction[],
  prices: Map<string, number>,
  today: string,
  /** 各檔的當日報酬(rankings 的 returns.D1)。昨收 = 現價 ÷ (1 + D1)。 */
  dayReturns: Map<string, number | null> = new Map(),
): PortfolioSummary & { missingPrices: string[] } {
  const holdings = buildHoldings(txs)
  let marketValue = 0
  let costBasis = 0
  let realized = 0
  let dividends = 0
  let todayChange = 0
  let todayKnown = false
  const missingPrices: string[] = []

  for (const h of holdings.values()) {
    realized += h.realized
    dividends += h.dividends
    if (h.shares <= 0) continue
    costBasis += h.shares * h.avgCost
    const px = prices.get(h.code)
    if (px === undefined) { missingPrices.push(h.code); continue }
    marketValue += h.shares * px

    // 昨收由現價與當日報酬回推。D1 為 -1(跌停到 0,實務上不會發生)
    // 會讓除法爆掉,故排除。
    const d1 = dayReturns.get(h.code)
    if (d1 !== undefined && d1 !== null && d1 > -1) {
      todayChange += h.shares * (px - px / (1 + d1))
      todayKnown = true
    }
  }

  // 總投入 = 所有買進付出的錢(含手續費)
  const invested = txs
    .filter((t) => t.type === 'buy')
    .reduce((s, t) => s + t.shares * t.price + t.fee, 0)

  const totalReturn = invested > 0
    ? (marketValue + realized + dividends - costBasis) / invested
    : null

  return {
    marketValue,
    todayChange: todayKnown ? todayChange : null,
    costBasis,
    unrealized: marketValue - costBasis,
    realized,
    dividends,
    totalReturn,
    xirr: xirr(toCashFlows(txs, marketValue, today)),
    missingPrices,
  }
}

/**
 * 轉成 XIRR 的現金流。規格 §6.2:
 * 買入為負、賣出與配息為正、期末市值為正。
 */
export function toCashFlows(
  txs: Transaction[],
  marketValue: number,
  today: string,
): CashFlow[] {
  const flows: CashFlow[] = txs
    // 分割沒有現金進出。混進去的話,price 欄位存的是**倍率**,
    // 會被當成一筆 4 元的現金流,把 XIRR 算歪。
    // 存提款是帳戶層級的現金流,這裡算的是「持股本身」的 XIRR,不納入;
    // 含現金帳的績效見 lib/performance.ts。
    .filter((t) => t.type !== 'split' && !isExternalFlow(t))
    .map((t) => {
      if (t.type === 'buy') return { date: t.date, amount: -(t.shares * t.price + t.fee) }
      if (t.type === 'sell') return { date: t.date, amount: t.shares * t.price - t.fee - t.tax }
      return { date: t.date, amount: t.shares * t.price - t.fee - t.tax }
    })
  // 期末市值當成「今天全部賣掉會拿回多少」,讓未實現的部分也計入年化
  if (marketValue > 0) flows.push({ date: today, amount: marketValue })
  return flows
}
