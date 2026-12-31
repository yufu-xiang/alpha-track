/**
 * 共用的績效與風險計算(計劃書 DATA-01「共用計算基準」)。
 *
 * 定義與 pipeline/metrics 逐項一致,排行榜、個股頁、回測、滾動報酬、壓力測試
 * 都從這裡取,不各寫一份:
 *
 * | 指標 | 定義 |
 * |---|---|
 * | 總報酬 | 期末值 ÷ 期初值 − 1,在同一條含息(還原)序列上計算 |
 * | CAGR | (1 + 總報酬)^(365.25 ÷ 日曆日數) − 1;日數 ≤ 0 或總報酬 < −100% 為 null |
 * | 最大回撤 | 每一點與此前最高點相比的最深跌幅,≤ 0 |
 * | 年化波動 | 期間報酬的**樣本**標準差 × √(每年期數);日資料 252、月資料 12 |
 * | 夏普值 | (年化報酬 − 無風險利率) ÷ 年化波動 |
 *
 * 無法計算一律回傳 null,絕不回傳 0、NaN 或 Infinity —— 「沒有資料」與
 * 「數值為零」是兩回事。金額與比例在這一層一律是小數(0.05 = 5%),顯示時才轉換。
 */
import type { Series } from '../types'

export const DAYS_PER_YEAR = 365.25
export const TRADING_DAYS_PER_YEAR = 252
export const MONTHS_PER_YEAR = 12

export interface DatedValue {
  /** ISO 日期 */
  date: string
  value: number
}

const DAY_MS = 86_400_000

export function isoToDay(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS)
}

export function dayToIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

export function daysBetween(fromIso: string, toIso: string): number {
  return isoToDay(toIso) - isoToDay(fromIso)
}

/** 把 `{start, days[], adj[]}` 展開成帶日期的序列。key 預設為含息的還原價。 */
export function toDated(series: Series, key: 'adj' | 'close' = 'adj'): DatedValue[] {
  if (!series.start) return []
  const base = isoToDay(series.start)
  const values = series[key]
  return series.days.map((d, i) => ({ date: dayToIso(base + d), value: values[i]! }))
}

export function totalReturn(start: number, end: number): number | null {
  if (!(start > 0) || !Number.isFinite(end)) return null
  return end / start - 1
}

export function cagr(total: number | null, calendarDays: number): number | null {
  if (total === null || calendarDays <= 0 || total < -1) return null
  if (total === -1) return -1
  return (1 + total) ** (DAYS_PER_YEAR / calendarDays) - 1
}

/** 相鄰兩點的變動率。任一點非正值時該段無法計算,整體回傳 null。 */
export function periodReturns(values: number[]): number[] | null {
  if (values.some((v) => !(v > 0))) return null
  const out: number[] = []
  for (let i = 1; i < values.length; i += 1) out.push(values[i]! / values[i - 1]! - 1)
  return out
}

export function annualizedVolatility(returns: number[], periodsPerYear: number): number | null {
  const n = returns.length
  if (n < 2) return null
  const mean = returns.reduce((s, r) => s + r, 0) / n
  const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1)
  return Math.sqrt(variance) * Math.sqrt(periodsPerYear)
}

export function sharpe(annualReturn: number | null, vol: number | null, riskFree: number):
  number | null {
  if (annualReturn === null || vol === null || vol === 0) return null
  return (annualReturn - riskFree) / vol
}

export interface DrawdownResult {
  /** 最深跌幅,≤ 0 */
  maxDrawdown: number
  /** 最深那一次的前高位置 */
  peakIndex: number
  /** 最深那一次的谷底位置 */
  troughIndex: number
  /** 回到前高的位置;期末仍未回到前高為 null —— 不得宣稱已恢復 */
  recoveryIndex: number | null
}

export function drawdown(values: number[]): DrawdownResult | null {
  if (values.length === 0 || values.some((v) => !(v > 0))) return null
  let peak = values[0]!
  let peakAt = 0
  let worst = 0
  let worstPeak = 0
  let worstTrough = 0
  values.forEach((v, i) => {
    if (v > peak) { peak = v; peakAt = i }
    const dd = v / peak - 1
    if (dd < worst) { worst = dd; worstPeak = peakAt; worstTrough = i }
  })
  let recovery: number | null = null
  if (worst < 0) {
    const target = values[worstPeak]!
    for (let i = worstTrough + 1; i < values.length; i += 1) {
      if (values[i]! >= target) { recovery = i; break }
    }
  }
  return { maxDrawdown: worst, peakIndex: worstPeak, troughIndex: worstTrough,
    recoveryIndex: recovery }
}

export function maxDrawdown(values: number[]): number | null {
  return drawdown(values)?.maxDrawdown ?? null
}

/** 每個月最後一個有資料的日子。月度回測與滾動報酬用它取樣。 */
export function monthEnds(series: DatedValue[]): DatedValue[] {
  const byMonth = new Map<string, DatedValue>()
  for (const point of series) byMonth.set(point.date.slice(0, 7), point)
  return [...byMonth.values()]
}

/**
 * 多條序列在共同日期上的值。只保留每一條都有資料的日子 ——
 * 不把缺值當成 0%,也不拿前一天的值補。
 */
export function alignByDate(seriesList: DatedValue[][]): { dates: string[]; values: number[][] } {
  if (seriesList.length === 0) return { dates: [], values: [] }
  const maps = seriesList.map((s) => new Map(s.map((p) => [p.date, p.value])))
  const dates = seriesList[0]!.map((p) => p.date)
    .filter((d) => maps.every((m) => m.has(d)))
  return { dates, values: maps.map((m) => dates.map((d) => m.get(d)!)) }
}

/** 樣本標準差(n − 1)。不足兩點回傳 null。 */
export function sampleStdev(values: number[]): number | null {
  const n = values.length
  if (n < 2) return null
  const mean = values.reduce((s, v) => s + v, 0) / n
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1))
}

/** 已排序陣列的分位數(線性內插)。空陣列回傳 null。 */
export function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}
