/**
 * 滾動報酬(計劃書 ROLL-01)。
 *
 * 以月底取樣,每一個月都當一次起點,往後持有 N 年,得到一個窗口。
 * 這樣看的是「不同時間進場、持有 N 年」的歷史分布,而不是某一組
 * 剛好被選中的起訖日。
 *
 * - 起點與終點都是月底(該月最後一個有價格的交易日),終點 = 起點後第 12N 個月。
 * - 窗口需要完整的 N 年;資料不足時窗口數為 0,**不縮短期間假裝有樣本**。
 * - 相鄰窗口高度重疊(五年窗口相鄰兩個共享 59 個月),樣本彼此不獨立,
 *   「正報酬窗口比例」是歷史描述,不是未來的機率。
 */
import { cagr, daysBetween, monthEnds, quantile, type DatedValue } from './analytics'

export interface RollingWindow {
  start: string
  end: string
  total: number
  annualized: number | null
}

export interface RollingStats {
  count: number
  best: RollingWindow | null
  worst: RollingWindow | null
  median: number | null
  p10: number | null
  p25: number | null
  p75: number | null
  p90: number | null
  /** 年化報酬 > 0 的窗口比例;沒有窗口為 null */
  positiveShare: number | null
}

export function rollingWindows(series: DatedValue[], years: number): RollingWindow[] {
  const months = monthEnds(series)
  const span = Math.round(years * 12)
  const out: RollingWindow[] = []
  for (let i = 0; i + span < months.length; i += 1) {
    const a = months[i]!
    const b = months[i + span]!
    if (!(a.value > 0) || !(b.value > 0)) continue
    const total = b.value / a.value - 1
    out.push({ start: a.date, end: b.date, total, annualized: cagr(total, daysBetween(a.date, b.date)) })
  }
  return out
}

/** 依年化報酬統計。 */
export function rollingStats(windows: RollingWindow[]): RollingStats {
  const usable = windows.filter((w) => w.annualized !== null)
  if (usable.length === 0) {
    return { count: 0, best: null, worst: null, median: null, p10: null, p25: null,
      p75: null, p90: null, positiveShare: null }
  }
  const sorted = [...usable].sort((a, b) => a.annualized! - b.annualized!)
  const values = sorted.map((w) => w.annualized!)
  return {
    count: usable.length,
    best: sorted.at(-1)!,
    worst: sorted[0]!,
    median: quantile(values, 0.5),
    p10: quantile(values, 0.1),
    p25: quantile(values, 0.25),
    p75: quantile(values, 0.75),
    p90: quantile(values, 0.9),
    positiveShare: usable.filter((w) => w.annualized! > 0).length / usable.length,
  }
}

/**
 * 把基準序列的窗口對到標的的窗口(相同起訖月份)。基準缺資料的窗口為 null,
 * 不拿相鄰月份頂替。
 */
export function matchWindows(target: RollingWindow[], benchmark: RollingWindow[]):
  (RollingWindow | null)[] {
  const byMonths = new Map(benchmark.map((w) => [`${w.start.slice(0, 7)}|${w.end.slice(0, 7)}`, w]))
  return target.map((w) => byMonths.get(`${w.start.slice(0, 7)}|${w.end.slice(0, 7)}`) ?? null)
}

/** 直方圖分箱。邊界為 [min, max],bins 個等寬區間。 */
export function histogram(values: number[], bins: number):
  { from: number; to: number; count: number }[] {
  if (values.length === 0 || bins <= 0) return []
  const min = Math.min(...values)
  const max = Math.max(...values)
  const width = (max - min) / bins || 1
  const out = Array.from({ length: bins }, (_, i) => ({
    from: min + i * width, to: min + (i + 1) * width, count: 0,
  }))
  for (const v of values) {
    const i = Math.min(bins - 1, Math.floor((v - min) / width))
    out[i]!.count += 1
  }
  return out
}
