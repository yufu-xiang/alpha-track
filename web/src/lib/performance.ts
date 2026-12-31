/**
 * 個人投資績效(計劃書 PERF-01)。由交易帳本與歷史收盤價重建每日資產。
 *
 * ## 兩種模式,畫面上必須標示用的是哪一種
 *
 * - 現金帳模式(帳本裡有「存入/提領」):外部現金流只有存入與提領。
 *   買賣、配息、分割都是組合內部的事件 —— 賣出變現但沒提領、配息進現金,
 *   都不是外部收入。總資產 = 持股市值 + 現金。
 * - 估算模式(沒有記錄任何存提款,舊帳本都是這樣):把每筆買進視為投入、
 *   賣出與配息視為提領。這是**假設**,不是事實,UI 要寫清楚。
 *
 * ## 估值
 *
 * 用各檔「只做分割還原」的收盤價(取當天或之前最近一筆)。那條價格序列是
 * 以最新尺度表示的;分割之前的日期,要再乘上使用者記錄的分割倍率才是當時的
 * 實際股價 —— 這樣分割前後持股 × 股價才連續,分割不會憑空變出價值。
 *
 * ## TWR
 *
 * 在每一個外部現金流的日期切開,以當天收盤估值,現金流視為收盤後發生:
 * 子期間報酬 = (當日總資產 − 當日淨流入)÷ 上一個切點的總資產 − 1,再連乘。
 * 月底也加入切點,用來畫圖與算年度報酬。
 */
import { cagr, daysBetween, drawdown, type DatedValue } from './analytics'
import { buildHoldings, isExternalFlow, type Transaction } from './portfolio'
import { xirr, type CashFlow } from './xirr'

export type PerformanceMode = 'ledger' | 'implied'

export interface PerformancePoint {
  date: string
  assets: number
  netInvested: number
  cash: number
  twrIndex: number
  drawdown: number
}

export interface PerformanceResult {
  mode: PerformanceMode
  startDate: string
  endDate: string
  points: PerformancePoint[]
  netInvested: number
  totalAssets: number
  cash: number
  holdingsValue: number
  twrTotal: number
  /** 未滿一年不年化 */
  twrCagr: number | null
  xirr: number | null
  maxDrawdown: number
  annual: { year: number; twr: number; partial: boolean }[]
  fees: number
  taxes: number
  dividends: number
  realized: number
  /** 外部淨流入的日期與金額(正 = 流入組合),供基準模擬使用 */
  flows: { date: string; amount: number }[]
  /** 現金帳模式下現金曾為負數:多半是漏記存入,結果僅供參考 */
  negativeCash: boolean
}

export type PerformanceOutcome =
  | { ok: true; result: PerformanceResult }
  | { ok: false; error: string }

function lastOnOrBefore(series: DatedValue[], date: string): number | null {
  let lo = 0
  let hi = series.length - 1
  let found: number | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (series[mid]!.date <= date) { found = series[mid]!.value; lo = mid + 1 } else hi = mid - 1
  }
  return found
}

function monthEndsBetween(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number) as [number, number]
  for (;;) {
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
    if (end >= to) break
    if (end >= from) out.push(end)
    m += 1
    if (m > 12) { m = 1; y += 1 }
  }
  return out
}

/** 外部淨流入:正數代表錢流入組合。 */
function externalFlow(tx: Transaction, mode: PerformanceMode): number {
  if (mode === 'ledger') {
    if (tx.type === 'deposit') return tx.price
    if (tx.type === 'withdraw') return -tx.price
    return 0
  }
  if (tx.type === 'buy') return tx.shares * tx.price + tx.fee
  if (tx.type === 'sell') return -(tx.shares * tx.price - tx.fee - tx.tax)
  if (tx.type === 'dividend') return -(tx.shares * tx.price - tx.fee - tx.tax)
  return 0
}

export function computePerformance(
  txs: Transaction[],
  closes: Map<string, DatedValue[]>,
  asOf: string,
): PerformanceOutcome {
  const sorted = [...txs].filter((t) => t.date <= asOf)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  if (sorted.length === 0) return { ok: false, error: '還沒有交易紀錄。' }
  const mode: PerformanceMode = sorted.some(isExternalFlow) ? 'ledger' : 'implied'

  const splitsByCode = new Map<string, { date: string; ratio: number }[]>()
  for (const t of sorted) {
    if (t.type === 'split' && t.price > 0) {
      splitsByCode.set(t.code, [...(splitsByCode.get(t.code) ?? []), { date: t.date, ratio: t.price }])
    }
  }
  /** 當時的實際股價 = 最新尺度的收盤 × 之後所有分割倍率 */
  const rawPrice = (code: string, date: string): number | null => {
    const series = closes.get(code)
    if (!series) return null
    const px = lastOnOrBefore(series, date)
    if (px === null) return null
    const later = (splitsByCode.get(code) ?? []).filter((s) => s.date > date)
    return later.reduce((p, s) => p * s.ratio, px)
  }

  const first = sorted[0]!.date
  const txDates = new Set(sorted.map((t) => t.date))
  const dates = [...new Set([...txDates, ...monthEndsBetween(first, asOf), asOf])].sort()

  const shares = new Map<string, number>()
  let cash = 0
  let netInvested = 0
  let negativeCash = false
  let fees = 0
  let taxes = 0
  let dividends = 0
  let index = 1
  let peak = 1
  let prev = 0
  const points: PerformancePoint[] = []
  const flows: { date: string; amount: number }[] = []
  let ti = 0

  for (const date of dates) {
    let flow = 0
    while (ti < sorted.length && sorted[ti]!.date === date) {
      const t = sorted[ti]!
      ti += 1
      const f = externalFlow(t, mode)
      flow += f
      if (t.type === 'buy') {
        shares.set(t.code, (shares.get(t.code) ?? 0) + t.shares)
        cash -= t.shares * t.price + t.fee
        fees += t.fee
      } else if (t.type === 'sell') {
        const held = shares.get(t.code) ?? 0
        const sold = Math.min(t.shares, held)
        shares.set(t.code, held - sold)
        cash += sold * t.price - t.fee - t.tax
        fees += t.fee
        taxes += t.tax
      } else if (t.type === 'dividend') {
        const net = t.shares * t.price - t.fee - t.tax
        cash += net
        dividends += net
      } else if (t.type === 'split') {
        if (t.price > 0) shares.set(t.code, (shares.get(t.code) ?? 0) * t.price)
      } else if (t.type === 'deposit') {
        cash += t.price
      } else if (t.type === 'withdraw') {
        cash -= t.price
      }
    }
    if (flow !== 0) flows.push({ date, amount: flow })
    netInvested += flow
    if (mode === 'ledger' && cash < -0.5) negativeCash = true

    let holdingsValue = 0
    for (const [code, n] of shares) {
      if (n <= 0) continue
      const px = rawPrice(code, date)
      if (px === null) {
        return { ok: false, error: `${code} 在 ${date} 之前沒有價格資料,無法重建這段期間的資產。` }
      }
      holdingsValue += n * px
    }
    const assets = holdingsValue + (mode === 'ledger' ? cash : 0)
    if (prev > 1e-9) index *= (assets - flow) / prev
    else if (flow > 0) index *= assets / flow
    peak = Math.max(peak, index)
    points.push({ date, assets, netInvested, cash: mode === 'ledger' ? cash : 0,
      twrIndex: index, drawdown: index / peak - 1 })
    prev = assets
  }

  const last = points.at(-1)!
  const xirrFlows: CashFlow[] = flows.map((f) => ({ date: f.date, amount: -f.amount }))
  if (last.assets > 0) xirrFlows.push({ date: last.date, amount: last.assets })

  // 年度 TWR:年底(或期末)指數 ÷ 上一年底指數
  const annual: PerformanceResult['annual'] = []
  const byYear = new Map<number, PerformancePoint>()
  for (const p of points) byYear.set(Number(p.date.slice(0, 4)), p)
  let base = 1
  for (const [year, p] of [...byYear.entries()].sort((a, b) => a[0] - b[0])) {
    annual.push({ year, twr: p.twrIndex / base - 1,
      partial: year === Number(first.slice(0, 4)) || p === last && !p.date.endsWith('-12-31') })
    base = p.twrIndex
  }

  const holdingsValue = last.assets - last.cash
  const days = daysBetween(points[0]!.date, last.date)
  const realized = [...buildHoldings(sorted).values()].reduce((s, h) => s + h.realized, 0)
  return {
    ok: true,
    result: {
      mode, startDate: points[0]!.date, endDate: last.date, points,
      netInvested: last.netInvested, totalAssets: last.assets, cash: last.cash, holdingsValue,
      twrTotal: last.twrIndex - 1,
      twrCagr: days >= 365 ? cagr(last.twrIndex - 1, days) : null,
      xirr: xirr(xirrFlows),
      maxDrawdown: drawdown(points.map((p) => p.twrIndex))?.maxDrawdown ?? 0,
      annual, fees, taxes, dividends, realized, flows, negativeCash,
    },
  }
}

export interface BenchmarkSimulation {
  finalValue: number
  xirr: number | null
  /** 同期間的基準總報酬(等於基準的 TWR) */
  twrTotal: number | null
  /** 提領金額超過基準部位時為 true:模擬在那之後不完整 */
  shortfall: boolean
}

/**
 * 以相同日期與金額的外部現金流投入基準(含息還原價)。
 * 正流入買進、負流入賣出;不計交易成本,讓比較只反映標的差異。
 */
export function simulateBenchmark(
  flows: { date: string; amount: number }[],
  benchmark: DatedValue[],
  asOf: string,
): BenchmarkSimulation | null {
  if (flows.length === 0 || benchmark.length === 0) return null
  let units = 0
  let shortfall = false
  for (const f of flows) {
    const px = lastOnOrBefore(benchmark, f.date)
    if (px === null) return null
    units += f.amount / px
    if (units < -1e-9) { shortfall = true; units = 0 }
  }
  const end = lastOnOrBefore(benchmark, asOf)
  const start = lastOnOrBefore(benchmark, flows[0]!.date)
  if (end === null || start === null) return null
  const finalValue = units * end
  const cf: CashFlow[] = flows.map((f) => ({ date: f.date, amount: -f.amount }))
  if (finalValue > 0) cf.push({ date: asOf, amount: finalValue })
  return { finalValue, xirr: xirr(cf), twrTotal: end / start - 1, shortfall }
}

/** 現金帳模式下目前的現金餘額;沒有存提款紀錄時為 0(估算模式沒有現金帳)。 */
export function ledgerCash(txs: Transaction[]): number {
  if (!txs.some(isExternalFlow)) return 0
  let cash = 0
  for (const t of txs) {
    if (t.type === 'deposit') cash += t.price
    else if (t.type === 'withdraw') cash -= t.price
    else if (t.type === 'buy') cash -= t.shares * t.price + t.fee
    else if (t.type === 'sell') cash += t.shares * t.price - t.fee - t.tax
    else if (t.type === 'dividend') cash += t.shares * t.price - t.fee - t.tax
  }
  return cash
}
