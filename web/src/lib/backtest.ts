/**
 * 多 ETF 投資組合的月度歷史回測(計劃書 BT-01)。純計算,與 UI 無關。
 *
 * ## 時序(每個月底依序)
 *
 * 1. 估值:每檔取**該月最後一個有價格的交易日**收盤。
 * 2. 配息(僅「保留現金」模式):除息日落在上月底之後、本月底(含)之前的配息,
 *    以上月底交易後的持有單位計算,於本月底記入現金。
 * 3. 外部投入:第一個月投入初始本金,之後每月投入固定金額。
 * 4. 交易:再平衡月份把全部資產調回目標配置(先賣後買);其他月份只把新資金
 *    依投入規則買入。成交價即當月底收盤。
 *
 * 決策只用到當下的價格與持倉,不會用到之後的資料。
 *
 * ## 兩種配息模式
 *
 * - 再投入:直接以含息的還原價計價。配息在除息日即依還原價的定義再投入,
 *   沒有手續費 —— 持有的是「還原單位」,不是券商帳上的股數。
 * - 保留現金:以只做分割還原的收盤價計價,配息進現金,不會自動買回;
 *   只有在再平衡月份才隨整體配置重新投入。
 *
 * ## 費用
 *
 * 只計交易手續費(費率與最低手續費)與賣出交易稅。基金內扣費用已經反映在
 * ETF 的價格裡,**不再另外扣**,否則會重複計算。允許零股(小數單位)。
 *
 * ## 績效與風險
 *
 * 外部投入不是獲利。TWR 以每月「期末價值 − 當月投入」÷「上月期末價值」鏈結,
 * 交易成本因此會反映在當月報酬裡;最大回撤、波動、夏普都以這條 TWR 指數計算,
 * 不直接對持續入金的總資產計算。XIRR 以實際投入日期與期末價值求解。
 */
import {
  annualizedVolatility, cagr, daysBetween, drawdown, MONTHS_PER_YEAR, sharpe,
} from './analytics'
import { xirr, type CashFlow } from './xirr'

export const CASH = 'CASH'

export type Rebalance = 'none' | 'monthly' | 'quarterly' | 'semiannual' | 'annual'
export type ContributionRule = 'target' | 'underweight'
export type DividendMode = 'reinvest' | 'cash'

export const REBALANCE_MONTHS: Record<Rebalance, number | null> = {
  none: null, monthly: 1, quarterly: 3, semiannual: 6, annual: 12,
}

export interface PricePoint {
  date: string
  /** 只做分割還原的收盤價(與配息金額同一尺度) */
  close: number
  /** 含息還原價 */
  adj: number
}

export interface AssetData {
  code: string
  prices: PricePoint[]
  /** amount 必須與 close 同尺度(個股頁資料的 amount_adj) */
  dividends: { exDate: string; amount: number }[]
}

export interface Allocation {
  code: string
  /** 小數,合計必須為 1。CASH 代表現金部位(不計息)。 */
  weight: number
}

export interface BacktestConfig {
  allocations: Allocation[]
  initial: number
  monthly: number
  /** YYYY-MM;null 代表自共同資料起點 */
  startMonth: string | null
  endMonth: string | null
  rebalance: Rebalance
  contribution: ContributionRule
  dividends: DividendMode
  /** 手續費率(小數),例如 0.001425 */
  feeRate: number
  /** 每筆最低手續費(元) */
  minFee: number
  /** 賣出交易稅率(小數),ETF 為 0.001 */
  sellTaxRate: number
}

export interface Trade {
  date: string
  code: string
  side: 'buy' | 'sell'
  units: number
  price: number
  amount: number
  fee: number
  tax: number
  reason: 'initial' | 'contribution' | 'rebalance'
}

export interface MonthPoint {
  date: string
  month: string
  value: number
  invested: number
  cash: number
  /** 排除外部現金流的績效指數,起點 1 */
  twrIndex: number
  /** 相對 TWR 指數前高的回撤,≤ 0 */
  drawdown: number
  weights: Record<string, number>
}

export interface BacktestResult {
  points: MonthPoint[]
  trades: Trade[]
  startDate: string
  endDate: string
  months: number
  finalValue: number
  invested: number
  netGain: number
  twrTotal: number
  /** 未滿一年不年化,為 null */
  twrCagr: number | null
  xirr: number | null
  maxDrawdown: number
  volatility: number | null
  sharpe: number | null
  fees: number
  taxes: number
  /** 保留現金模式下累積領到的配息 */
  dividendsReceived: number
  finalCash: number
}

export type BacktestOutcome = { ok: true; result: BacktestResult } | { ok: false; error: string }

const EPS = 1e-6
const MIN_TRADE = 1

export function validateConfig(config: BacktestConfig): string | null {
  const { allocations } = config
  if (allocations.length === 0) return '至少要有一項配置。'
  const codes = allocations.map((a) => a.code)
  if (new Set(codes).size !== codes.length) return '配置中有重複的標的。'
  if (allocations.some((a) => !(a.weight >= 0) || a.weight > 1)) return '配置比例必須介於 0% 到 100%。'
  const sum = allocations.reduce((s, a) => s + a.weight, 0)
  if (Math.abs(sum - 1) > 1e-6) {
    return `配置合計必須為 100%,目前是 ${(sum * 100).toFixed(2)}%。`
  }
  if (!allocations.some((a) => a.code !== CASH && a.weight > 0)) return '至少要有一檔 ETF 的配置大於 0%。'
  if (!(config.initial >= 0) || !(config.monthly >= 0)) return '投入金額不可為負數。'
  if (config.initial + config.monthly <= 0) return '初始本金與每月投入不可同時為 0。'
  if (!(config.feeRate >= 0) || !(config.minFee >= 0) || !(config.sellTaxRate >= 0)) {
    return '費用設定不可為負數。'
  }
  if (config.startMonth && config.endMonth && config.startMonth > config.endMonth) {
    return '起始月份晚於結束月份。'
  }
  return null
}

/** 每檔每月最後一個交易日的價格。 */
function monthMap(prices: PricePoint[]): Map<string, PricePoint> {
  const map = new Map<string, PricePoint>()
  for (const p of prices) map.set(p.date.slice(0, 7), p)
  return map
}

/**
 * 所有標的都有資料的連續月份。中間某個月缺價(整月沒有成交)時回傳錯誤 ——
 * 不拿前一個月的價格補,也不把缺值當成 0%。
 */
export function commonMonths(
  assets: AssetData[], startMonth: string | null, endMonth: string | null,
): { ok: true; months: string[] } | { ok: false; error: string } {
  if (assets.length === 0) return { ok: false, error: '沒有可回測的標的。' }
  const maps = assets.map((a) => monthMap(a.prices))
  const firsts = maps.map((m) => [...m.keys()][0])
  const lasts = maps.map((m) => [...m.keys()].at(-1))
  if (firsts.some((f) => f === undefined)) {
    const missing = assets.filter((_, i) => firsts[i] === undefined).map((a) => a.code)
    return { ok: false, error: `${missing.join('、')} 沒有價格資料。` }
  }
  let from = firsts.reduce((a, b) => (a! > b! ? a : b))!
  let to = lasts.reduce((a, b) => (a! < b! ? a : b))!
  if (startMonth && startMonth > from) from = startMonth
  if (endMonth && endMonth < to) to = endMonth
  if (from > to) return { ok: false, error: '所選標的沒有共同的資料期間。' }
  const months: string[] = []
  for (let m = from; m <= to; m = nextMonth(m)) {
    const gap = assets.find((_, i) => !maps[i]!.has(m))
    if (gap) return { ok: false, error: `${gap.code} 在 ${m} 沒有任何價格資料,無法回測這段期間。` }
    months.push(m)
  }
  return { ok: true, months }
}

export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

interface FeeModel { feeRate: number; minFee: number; sellTaxRate: number }

function buyFee(amount: number, f: FeeModel): number {
  return amount > 0 ? Math.max(f.minFee, amount * f.feeRate) : 0
}

/** 預算 budget(含手續費)最多能買多少。連最低手續費都不夠時回傳 0。 */
export function affordable(budget: number, f: FeeModel): number {
  if (budget <= f.minFee) return 0
  const proportional = budget / (1 + f.feeRate)
  if (proportional * f.feeRate >= f.minFee) return proportional
  return budget - f.minFee
}

export function runBacktest(config: BacktestConfig, data: AssetData[]): BacktestOutcome {
  const invalid = validateConfig(config)
  if (invalid) return { ok: false, error: invalid }

  const targets = new Map(config.allocations.map((a) => [a.code, a.weight]))
  const codes = config.allocations.map((a) => a.code).filter((c) => c !== CASH)
  const byCode = new Map(data.map((d) => [d.code, d]))
  const assets: AssetData[] = []
  for (const code of codes) {
    const d = byCode.get(code)
    if (!d) return { ok: false, error: `找不到 ${code} 的價格資料。` }
    assets.push(d)
  }
  const window = commonMonths(assets, config.startMonth, config.endMonth)
  if (!window.ok) return window
  const months = window.months
  if (months.length < 2) return { ok: false, error: '共同資料期間不足兩個月,無法回測。' }

  const priceKey = config.dividends === 'reinvest' ? 'adj' : 'close'
  const maps = new Map(assets.map((a) => [a.code, monthMap(a.prices)]))
  const fees: FeeModel = config
  const units = new Map(codes.map((c) => [c, 0]))
  let cash = 0
  let invested = 0
  let totalFees = 0
  let totalTaxes = 0
  let dividendsReceived = 0
  const trades: Trade[] = []
  const points: MonthPoint[] = []
  const flows: CashFlow[] = []
  let index = 1
  let peak = 1
  let prevValue = 0
  let prevDate = ''

  const priceOf = (code: string, month: string) => maps.get(code)!.get(month)![priceKey]
  const valueAt = (month: string) => codes.reduce(
    (s, c) => s + units.get(c)! * priceOf(c, month), cash)

  const buy = (code: string, budget: number, date: string, month: string,
    reason: Trade['reason']) => {
    const amount = affordable(Math.min(budget, cash), fees)
    if (amount < MIN_TRADE) return
    const fee = buyFee(amount, fees)
    const price = priceOf(code, month)
    units.set(code, units.get(code)! + amount / price)
    cash -= amount + fee
    totalFees += fee
    trades.push({ date, code, side: 'buy', units: amount / price, price, amount, fee, tax: 0, reason })
  }

  const sell = (code: string, amount: number, date: string, month: string) => {
    const price = priceOf(code, month)
    const held = units.get(code)! * price
    const gross = Math.min(amount, held)
    if (gross < MIN_TRADE) return
    const fee = buyFee(gross, fees)
    const tax = gross * fees.sellTaxRate
    units.set(code, units.get(code)! - gross / price)
    cash += gross - fee - tax
    totalFees += fee
    totalTaxes += tax
    trades.push({ date, code, side: 'sell', units: gross / price, price, amount: gross, fee, tax,
      reason: 'rebalance' })
  }

  const rebalanceEvery = REBALANCE_MONTHS[config.rebalance]

  months.forEach((month, k) => {
    const date = codes.map((c) => maps.get(c)!.get(month)!.date).sort().at(-1)!

    // 2. 配息入帳(保留現金模式)。持有單位是上月底交易後的數量。
    if (config.dividends === 'cash' && k > 0) {
      for (const asset of assets) {
        const paid = asset.dividends
          .filter((d) => d.exDate > prevDate && d.exDate <= date)
          .reduce((s, d) => s + d.amount, 0)
        if (paid > 0) {
          const amount = paid * units.get(asset.code)!
          cash += amount
          dividendsReceived += amount
        }
      }
    }

    // 3. 外部投入
    const flow = k === 0 ? config.initial : config.monthly
    if (flow > 0) {
      cash += flow
      invested += flow
      flows.push({ date, amount: -flow })
    }

    // 4. 交易
    const reason: Trade['reason'] = k === 0 ? 'initial' : 'contribution'
    const isRebalance = k > 0 && rebalanceEvery !== null && k % rebalanceEvery === 0
    if (k === 0 || isRebalance) {
      const total = valueAt(month)
      // 先賣超配的,再買低配的 —— 先買的話可能現金不夠。
      for (const code of codes) {
        const excess = units.get(code)! * priceOf(code, month) - total * targets.get(code)!
        if (excess > MIN_TRADE) sell(code, excess, date, month)
      }
      const totalAfterSells = valueAt(month)
      for (const code of codes) {
        const deficit = totalAfterSells * targets.get(code)! - units.get(code)! * priceOf(code, month)
        if (deficit > MIN_TRADE) buy(code, deficit, date, month, k === 0 ? reason : 'rebalance')
      }
    } else if (flow > 0) {
      const plan = allocateContribution(flow, month)
      for (const [code, budget] of plan) buy(code, budget, date, month, reason)
    }

    // 估值與 TWR:期末價值扣掉當月投入,除以上月期末價值。
    const value = valueAt(month)
    if (prevValue > EPS) {
      index *= (value - flow) / prevValue
    } else if (flow > 0) {
      // 還沒有任何部位(第一個月,或初始本金為 0 時的第一筆投入):
      // 以投入金額為基準,買進的手續費因此反映在第一期報酬裡。
      index *= value / flow
    }
    peak = Math.max(peak, index)
    const weights: Record<string, number> = {}
    for (const code of codes) weights[code] = value > 0 ? units.get(code)! * priceOf(code, month) / value : 0
    weights[CASH] = value > 0 ? cash / value : 0
    points.push({ date, month, value, invested, cash, twrIndex: index,
      drawdown: index / peak - 1, weights })
    prevValue = value
    prevDate = date
  })

  function allocateContribution(flow: number, month: string): Map<string, number> {
    const plan = new Map<string, number>()
    if (config.contribution === 'target') {
      for (const code of codes) plan.set(code, flow * targets.get(code)!)
      return plan
    }
    // 新資金優先補足低配部位:先依缺口比例分配,缺口補完還有剩再依目標比例。
    const total = valueAt(month)   // 已含本月投入的現金
    const current = new Map(codes.map((c) => [c, units.get(c)! * priceOf(c, month)]))
    const cashTarget = targets.get(CASH) ?? 0
    const cashHeld = cash - flow
    const deficits = new Map<string, number>()
    for (const code of codes) {
      deficits.set(code, Math.max(0, total * targets.get(code)! - current.get(code)!))
    }
    const cashDeficit = Math.max(0, total * cashTarget - cashHeld)
    const deficitSum = [...deficits.values()].reduce((s, v) => s + v, 0) + cashDeficit
    let remaining = flow
    if (deficitSum > EPS) {
      const scale = Math.min(1, flow / deficitSum)
      for (const code of codes) {
        const amount = deficits.get(code)! * scale
        plan.set(code, amount)
        remaining -= amount
      }
      remaining -= cashDeficit * scale
    }
    if (remaining > EPS) {
      for (const code of codes) {
        plan.set(code, (plan.get(code) ?? 0) + remaining * targets.get(code)!)
      }
    }
    return plan
  }

  const last = points.at(-1)!
  flows.push({ date: last.date, amount: last.value })
  const monthlyReturns = points.slice(1).map((p, i) => p.twrIndex / points[i]!.twrIndex - 1)
  const days = daysBetween(points[0]!.date, last.date)
  const twrTotal = last.twrIndex - 1
  const twrCagr = days >= 365 ? cagr(twrTotal, days) : null
  const vol = annualizedVolatility(monthlyReturns, MONTHS_PER_YEAR)
  return {
    ok: true,
    result: {
      points, trades,
      startDate: points[0]!.date, endDate: last.date, months: points.length,
      finalValue: last.value, invested, netGain: last.value - invested,
      twrTotal, twrCagr,
      xirr: xirr(flows),
      maxDrawdown: drawdown(points.map((p) => p.twrIndex))!.maxDrawdown,
      volatility: vol,
      sharpe: null,
      fees: totalFees, taxes: totalTaxes, dividendsReceived, finalCash: last.cash,
    },
  }
}

/** 夏普值需要無風險利率(來自 meta.json),由呼叫端補上。 */
export function withSharpe(result: BacktestResult, riskFree: number): BacktestResult {
  return { ...result, sharpe: sharpe(result.twrCagr, result.volatility, riskFree) }
}

/**
 * 交易明細與每月資產的 CSV。字串欄位若以 = + - @ 開頭,前置單引號,
 * 避免試算表把它當公式執行(CSV injection)。數值欄位原樣輸出。
 */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return ''
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
    let text = v
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  return rows.map((r) => r.map(cell).join(',')).join('\n')
}
