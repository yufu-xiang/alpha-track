/**
 * 海外股息預扣稅的稅後報酬估算(計劃書 GLOBAL-01:股息預扣只做使用者自訂假設)。
 *
 * 資料商的還原價假設配息全額再投入。每一天:
 *   還原價漲幅 = 價格漲幅 × (1 + 當日配息率)
 * 因此當日配息率 g = (adj_t / adj_{t−1}) ÷ (close_t / close_{t−1}) − 1。
 * 稅後只把 g × (1 − 稅率) 再投入:
 *   稅後序列_t = 稅後序列_{t−1} × (close_t / close_{t−1}) × (1 + g × (1 − 稅率))
 *
 * 這是近似:資料商的還原方式、四捨五入與配息日都可能造成細微差異;
 * 稅率是使用者輸入的假設,本站不判斷任何人的實際稅務身分。
 */
import { cagr, daysBetween, type DatedValue } from './analytics'

export function afterTaxSeries(
  dates: string[], close: number[], adj: number[], taxRate: number,
): DatedValue[] {
  if (dates.length === 0) return []
  const out: DatedValue[] = [{ date: dates[0]!, value: adj[0]! }]
  let v = adj[0]!
  for (let i = 1; i < dates.length; i += 1) {
    const priceGrowth = close[i]! / close[i - 1]!
    const totalGrowth = adj[i]! / adj[i - 1]!
    // 只有正的配息率才是配息;負值是資料商四捨五入的雜訊,不當成「負配息」課稅。
    const g = Math.max(0, totalGrowth / priceGrowth - 1)
    v *= priceGrowth * (1 + g * (1 - taxRate))
    out.push({ date: dates[i]!, value: v })
  }
  return out
}

/** 以最後一天為終點,回推 N 年(取當天或之前最近一天)的總報酬與年化。資料不足為 null。 */
export function trailing(series: DatedValue[], years: number): { total: number; annualized: number | null } | null {
  if (series.length < 2) return null
  const end = series.at(-1)!
  const d = new Date(`${end.date}T00:00:00Z`)
  d.setUTCFullYear(d.getUTCFullYear() - years)
  const target = d.toISOString().slice(0, 10)
  if (series[0]!.date > target) return null
  let start = series[0]!
  for (const p of series) { if (p.date <= target) start = p; else break }
  const total = end.value / start.value - 1
  return { total, annualized: years >= 1 ? cagr(total, daysBetween(start.date, end.date)) : null }
}
