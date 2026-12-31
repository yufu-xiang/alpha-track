/**
 * 多幣別換算(計劃書 GLOBAL-01)。
 *
 * 台幣價值 = 原幣價格 × 當天或之前最近一筆匯率。不用之後的匯率,也不用最新匯率回填歷史;
 * 沒有匯率的日期是「待估值」,不輸出,也不當成 0。
 */
import { dayToIso, isoToDay, type DatedValue } from './analytics'

export function convertSeries(local: DatedValue[], fx: DatedValue[]): DatedValue[] {
  const out: DatedValue[] = []
  let j = -1
  for (const p of local) {
    while (j + 1 < fx.length && fx[j + 1]!.date <= p.date) j += 1
    if (j < 0 || !(fx[j]!.value > 0)) continue
    out.push({ date: p.date, value: p.value * fx[j]!.value })
  }
  return out
}

/** 全球 ETF 明細 → 原幣與台幣兩條含息序列。明細裡的 fx 已是同日或之前最近一筆。 */
export function globalSeries(detail: { series: { start: string | null; days: number[]; adj: number[]; fx: number[] } }):
  { local: DatedValue[]; twd: DatedValue[] } {
  const s = detail.series
  if (!s.start) return { local: [], twd: [] }
  const base = isoToDay(s.start)
  const local = s.days.map((d, i) => ({ date: dayToIso(base + d), value: s.adj[i]! }))
  const fx = s.days.map((d, i) => ({ date: dayToIso(base + d), value: s.fx[i]! }))
  return { local, twd: convertSeries(local, fx) }
}
