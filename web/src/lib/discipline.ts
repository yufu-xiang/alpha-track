/**
 * 投資紀律與再平衡提醒(計劃書 DISC-01)。
 *
 * 只提供檢視與試算,不構成交易指令,也不自動下單。提醒只在站內顯示 ——
 * 這是靜態網站,關掉網頁就不會有推播。日期一律以 Asia/Taipei 判斷,
 * 不用 UTC:台北 1 號早上 7 點在 UTC 還是上個月。
 */
import { commission, sellTaxRate, type FeeConfig } from './fees'

const KEY = 'alpha-track:discipline'
export const DISCIPLINE_VERSION = 1

export interface DisciplineSettings {
  /** 絕對偏離門檻(百分點,小數):0.05 = 5 個百分點。null = 不檢查 */
  driftAbs: number | null
  /** 相對偏離門檻(小數):0.25 = 偏離目標的 25%。null = 不檢查 */
  driftRel: number | null
  /** 定期檢視週期(月) */
  reviewEveryMonths: 1 | 3 | 6 | 12
  lastReviewed: string | null
  /** 單一 ETF 比重上限(小數)。null = 不檢查 */
  concentration: number | null
}

export const DEFAULT_DISCIPLINE: DisciplineSettings = {
  driftAbs: 0.05, driftRel: null, reviewEveryMonths: 3, lastReviewed: null, concentration: null,
}

export interface ReminderState {
  /** 已完成或已讀:提醒 id → true */
  done: Record<string, true>
  /** 稍後提醒:提醒 id → 在這個日期之前不顯示 */
  snoozed: Record<string, string>
}

export interface Reminder {
  /** 含期間的穩定 id,同一件事同一期只提醒一次 */
  id: string
  kind: 'drift' | 'plan' | 'review' | 'concentration'
  title: string
  detail: string
}

export function taipeiToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
  return parts
}

export interface DriftRow { code: string; weight: number; target: number }

/** 偏離:絕對 = 實際 − 目標(百分點);相對 = 絕對 ÷ 目標。 */
export function driftOf(row: DriftRow): { abs: number; rel: number | null } {
  const abs = row.weight - row.target
  return { abs, rel: row.target > 0 ? abs / row.target : null }
}

export function computeReminders(input: {
  rows: DriftRow[]
  settings: DisciplineSettings
  today: string
  plan?: { name: string; shortfall: number; dayOfMonth: number } | null
  state: ReminderState
}): Reminder[] {
  const { rows, settings, today, state } = input
  const month = today.slice(0, 7)
  const out: Reminder[] = []
  for (const row of rows) {
    const d = driftOf(row)
    const absHit = settings.driftAbs !== null && Math.abs(d.abs) > settings.driftAbs
    const relHit = settings.driftRel !== null && d.rel !== null && Math.abs(d.rel) > settings.driftRel
    if (absHit || relHit) {
      const pp = (d.abs * 100).toFixed(1)
      out.push({
        id: `drift:${row.code}:${month}`, kind: 'drift',
        title: `${row.code} 配置偏離 ${Number(pp) > 0 ? '+' : ''}${pp} 個百分點`,
        detail: `目標 ${(row.target * 100).toFixed(1)}%、目前 ${(row.weight * 100).toFixed(1)}%`
          + (d.rel !== null ? `(相對偏離 ${(d.rel * 100).toFixed(0)}%)` : '')
          + '。可在下方再平衡預覽試算調整金額。',
      })
    }
    if (settings.concentration !== null && row.weight > settings.concentration) {
      out.push({
        id: `concentration:${row.code}:${month}`, kind: 'concentration',
        title: `${row.code} 占組合 ${(row.weight * 100).toFixed(1)}%`,
        detail: `超過你設定的單一 ETF 上限 ${(settings.concentration * 100).toFixed(0)}%。`,
      })
    }
  }
  const plan = input.plan
  if (plan && plan.shortfall > 0 && Number(today.slice(8, 10)) >= plan.dayOfMonth) {
    out.push({
      id: `plan:${plan.name}:${month}`, kind: 'plan',
      title: `本月計畫「${plan.name}」尚差 ${Math.round(plan.shortfall).toLocaleString('zh-TW')} 元`,
      detail: `已過每月投入日(${plan.dayOfMonth} 日)。確認入帳後在交易紀錄新增存入或買進。`,
    })
  }
  const due = reviewDue(settings, today)
  if (due) {
    out.push({
      id: `review:${due}`, kind: 'review',
      title: '定期檢視時間到了',
      detail: settings.lastReviewed
        ? `上次檢視是 ${settings.lastReviewed},週期 ${settings.reviewEveryMonths} 個月。`
        : `尚未記錄過檢視,週期 ${settings.reviewEveryMonths} 個月。`,
    })
  }
  return out.filter((r) => !state.done[r.id] && !(state.snoozed[r.id] && state.snoozed[r.id]! > today))
}

/** 下次檢視日已到則回傳該日期,否則 null。 */
export function reviewDue(settings: DisciplineSettings, today: string): string | null {
  if (!settings.lastReviewed) return today
  const [y, m, d] = settings.lastReviewed.split('-').map(Number) as [number, number, number]
  const next = new Date(Date.UTC(y, m - 1 + settings.reviewEveryMonths, d)).toISOString().slice(0, 10)
  return next <= today ? next : null
}

export interface RebalanceTrade {
  code: string
  side: 'buy' | 'sell'
  shares: number
  amount: number
  fee: number
  tax: number
}

export interface RebalancePreview {
  trades: RebalanceTrade[]
  before: Record<string, number>
  after: Record<string, number>
  cashLeft: number
  costs: number
}

/**
 * 再平衡預覽。mode = full:賣超配、買低配;new-money:只用可用現金與新資金
 * 買低配部位,不賣出。整股成交,手續費與交易稅依使用者設定與 ETF 類別估算。
 */
export function rebalancePreview(input: {
  holdings: { code: string; shares: number; price: number; category: string | null;
    isLeveraged: boolean; isInverse: boolean }[]
  targets: Record<string, number>
  cash: number
  newMoney: number
  mode: 'full' | 'new-money'
  fees: FeeConfig
  date: string
}): RebalancePreview {
  const { holdings, targets, fees } = input
  const value = (h: { shares: number; price: number }) => h.shares * h.price
  const invested = holdings.reduce((s, h) => s + value(h), 0)
  const total = invested + input.cash + input.newMoney
  const before = Object.fromEntries(holdings.map((h) => [h.code, invested > 0 ? value(h) / invested : 0]))
  let cash = input.cash + input.newMoney
  const shares = new Map(holdings.map((h) => [h.code, h.shares]))
  const trades: RebalanceTrade[] = []

  if (input.mode === 'full') {
    for (const h of holdings) {
      const excess = value(h) - total * (targets[h.code] ?? 0)
      const n = Math.floor(excess / h.price)
      if (n <= 0) continue
      const amount = n * h.price
      const fee = commission(amount, fees)
      // 海外 ETF(「市場:代號」)沒有台灣證交稅。
      const tax = h.code.includes(':') ? 0 : Math.round(amount * sellTaxRate({ category: h.category,
        isLeveraged: h.isLeveraged, isInverse: h.isInverse, date: input.date }))
      shares.set(h.code, shares.get(h.code)! - n)
      cash += amount - fee - tax
      trades.push({ code: h.code, side: 'sell', shares: n, amount, fee, tax })
    }
  }
  // 依缺口由大到小買進,現金不足就停。
  const deficits = holdings
    .map((h) => ({ h, gap: total * (targets[h.code] ?? 0) - shares.get(h.code)! * h.price }))
    .filter((x) => x.gap > 0)
    .sort((a, b) => b.gap - a.gap)
  for (const { h, gap } of deficits) {
    let n = Math.floor(Math.min(gap, cash) / h.price)
    while (n > 0 && n * h.price + commission(n * h.price, fees) > cash) n -= 1
    if (n <= 0) continue
    const amount = n * h.price
    const fee = commission(amount, fees)
    shares.set(h.code, shares.get(h.code)! + n)
    cash -= amount + fee
    trades.push({ code: h.code, side: 'buy', shares: n, amount, fee, tax: 0 })
  }
  const afterInvested = holdings.reduce((s, h) => s + shares.get(h.code)! * h.price, 0)
  const after = Object.fromEntries(holdings.map((h) =>
    [h.code, afterInvested > 0 ? shares.get(h.code)! * h.price / afterInvested : 0]))
  return { trades, before, after, cashLeft: cash,
    costs: trades.reduce((s, t) => s + t.fee + t.tax, 0) }
}

export function loadDiscipline(): { settings: DisciplineSettings; state: ReminderState } {
  const empty = { settings: DEFAULT_DISCIPLINE, state: { done: {}, snoozed: {} } }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return empty
    const p = JSON.parse(raw) as { settings?: Partial<DisciplineSettings>; state?: Partial<ReminderState> }
    const s = { ...DEFAULT_DISCIPLINE, ...(p.settings ?? {}) }
    const nullableFrac = (v: unknown) => (v === null || (typeof v === 'number' && v >= 0 && v <= 1) ? v : null)
    return {
      settings: {
        driftAbs: nullableFrac(s.driftAbs) as number | null,
        driftRel: typeof s.driftRel === 'number' && s.driftRel >= 0 ? s.driftRel : null,
        reviewEveryMonths: [1, 3, 6, 12].includes(s.reviewEveryMonths as number)
          ? s.reviewEveryMonths : 3,
        lastReviewed: typeof s.lastReviewed === 'string' ? s.lastReviewed : null,
        concentration: nullableFrac(s.concentration) as number | null,
      },
      state: {
        done: typeof p.state?.done === 'object' && p.state.done ? p.state.done : {},
        snoozed: typeof p.state?.snoozed === 'object' && p.state.snoozed ? p.state.snoozed : {},
      },
    }
  } catch {
    return empty
  }
}

export function saveDiscipline(settings: DisciplineSettings, state: ReminderState): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: DISCIPLINE_VERSION, settings, state }))
    return true
  } catch {
    return false
  }
}
