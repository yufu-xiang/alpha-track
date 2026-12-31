/**
 * 定期投資計畫(計劃書 PLAN-01)。
 *
 * 計畫是使用者自己設定的意圖,不是交易:修改計畫不會改動任何已完成的交易,
 * 試算出的買進建議也要使用者確認後才會寫進帳本。
 *
 * 「實際投入」的口徑跟著績效模式走:帳本有存提款時用外部淨投入(存入 − 提領);
 * 沒有時用買進金額 − 賣出金額估算,並由 UI 標示。
 */
import { commission, type FeeConfig } from './fees'
import { isExternalFlow, type Transaction } from './portfolio'

const KEY = 'alpha-track:plans'
export const PLAN_STORE_VERSION = 1

export interface InvestmentPlan {
  id: string
  name: string
  /** 每月計畫投入金額 */
  monthlyAmount: number
  /** 計畫起始月份 YYYY-MM */
  startMonth: string
  /** 每月投入日(1–28) */
  dayOfMonth: number
  /** 選填目標 */
  targetAmount: number | null
  targetDate: string | null
  /** 各 ETF 的目標比重(小數),合計應為 1 */
  allocations: Record<string, number>
}

export interface PlanMonth {
  month: string
  planned: number
  actual: number
  /** 實際 ÷ 計畫;計畫為 0 時為 null */
  completion: number | null
  shortfall: number
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number) as [number, number]
  const [ty, tm] = to.split('-').map(Number) as [number, number]
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) { m = 1; y += 1 }
  }
  return out
}

/** 每月實際淨投入。 */
export function actualByMonth(txs: Transaction[]): { mode: 'ledger' | 'implied'; byMonth: Map<string, number> } {
  const ledger = txs.some(isExternalFlow)
  const byMonth = new Map<string, number>()
  for (const t of txs) {
    let v = 0
    if (ledger) {
      if (t.type === 'deposit') v = t.price
      else if (t.type === 'withdraw') v = -t.price
    } else if (t.type === 'buy') v = t.shares * t.price + t.fee
    else if (t.type === 'sell') v = -(t.shares * t.price - t.fee - t.tax)
    if (v !== 0) byMonth.set(t.date.slice(0, 7), (byMonth.get(t.date.slice(0, 7)) ?? 0) + v)
  }
  return { mode: ledger ? 'ledger' : 'implied', byMonth }
}

export function planProgress(plan: InvestmentPlan, txs: Transaction[], currentMonth: string):
  { mode: 'ledger' | 'implied'; months: PlanMonth[]; yearPlanned: number; yearActual: number } {
  const { mode, byMonth } = actualByMonth(txs)
  const months = plan.startMonth <= currentMonth ? monthsBetween(plan.startMonth, currentMonth) : []
  const rows = months.map((month) => {
    const actual = byMonth.get(month) ?? 0
    const planned = plan.monthlyAmount
    return { month, planned, actual,
      completion: planned > 0 ? actual / planned : null,
      shortfall: Math.max(0, planned - actual) }
  })
  const year = currentMonth.slice(0, 4)
  const inYear = rows.filter((r) => r.month.startsWith(year))
  return {
    mode, months: rows,
    yearPlanned: inYear.reduce((s, r) => s + r.planned, 0),
    yearActual: inYear.reduce((s, r) => s + r.actual, 0),
  }
}

export interface PurchaseSuggestion {
  code: string
  budget: number
  price: number
  shares: number
  amount: number
  fee: number
}

/**
 * 把一筆金額分配到各 ETF。rule = target 依目標比重;underweight 先補足低配。
 * 股數取整數(整股)或允許零股;手續費依使用者的費率設定。只是試算,不下單。
 */
export function suggestPurchases(
  amount: number,
  allocations: Record<string, number>,
  marketValues: Map<string, number>,
  prices: Map<string, number>,
  rule: 'target' | 'underweight',
  fees: FeeConfig,
  wholeShares: boolean,
): PurchaseSuggestion[] {
  const codes = Object.keys(allocations).filter((c) => allocations[c]! > 0)
  const budgets = new Map<string, number>()
  if (rule === 'target') {
    for (const c of codes) budgets.set(c, amount * allocations[c]!)
  } else {
    const total = [...marketValues.values()].reduce((s, v) => s + v, 0) + amount
    const deficits = codes.map((c) => Math.max(0, total * allocations[c]! - (marketValues.get(c) ?? 0)))
    const sum = deficits.reduce((s, v) => s + v, 0)
    const scale = sum > 0 ? Math.min(1, amount / sum) : 0
    let left = amount
    codes.forEach((c, i) => { const b = deficits[i]! * scale; budgets.set(c, b); left -= b })
    if (left > 1e-6) for (const c of codes) budgets.set(c, budgets.get(c)! + left * allocations[c]!)
  }
  return codes.flatMap((code) => {
    const price = prices.get(code)
    const budget = budgets.get(code) ?? 0
    if (!price || price <= 0 || budget <= 0) return []
    // 先扣掉手續費再算股數:預算是含手續費的總支出。
    let shares = (budget - commission(budget, fees)) / price
    if (wholeShares) shares = Math.floor(shares)
    if (shares <= 0) return []
    const gross = shares * price
    return [{ code, budget, price, shares, amount: gross, fee: commission(gross, fees) }]
  })
}

export function loadPlans(): InvestmentPlan[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { plans?: unknown }
    if (!Array.isArray(parsed.plans)) return []
    return parsed.plans.filter(isPlan)
  } catch {
    return []
  }
}

export function savePlans(plans: InvestmentPlan[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: PLAN_STORE_VERSION, plans }))
    return true
  } catch {
    return false
  }
}

function isPlan(v: unknown): v is InvestmentPlan {
  if (typeof v !== 'object' || v === null) return false
  const p = v as Record<string, unknown>
  return typeof p.id === 'string' && typeof p.name === 'string'
    && typeof p.monthlyAmount === 'number' && p.monthlyAmount >= 0
    && typeof p.startMonth === 'string' && /^\d{4}-\d{2}$/.test(p.startMonth)
    && typeof p.dayOfMonth === 'number' && p.dayOfMonth >= 1 && p.dayOfMonth <= 28
    && (p.targetAmount === null || typeof p.targetAmount === 'number')
    && (p.targetDate === null || typeof p.targetDate === 'string')
    && typeof p.allocations === 'object' && p.allocations !== null
    && Object.values(p.allocations).every((w) => typeof w === 'number' && w >= 0 && w <= 1)
}
