import { describe, expect, it } from 'vitest'
import { afterTaxSeries, trailing } from './withholding'

describe('股息預扣稅後估算', () => {
  const dates = ['2026-01-02', '2026-01-05', '2026-01-06']
  const close = [100, 98, 99]           // 1/5 除息 2 元
  const adj = [100, 100, 101.0204]      // 含息:1/5 持平

  it('稅率 0 時等於資料商的還原價', () => {
    const s = afterTaxSeries(dates, close, adj, 0)
    s.forEach((p, i) => expect(p.value).toBeCloseTo(adj[i]!, 4))
  })

  it('稅率 30%:配息只有 70% 再投入', () => {
    const s = afterTaxSeries(dates, close, adj, 0.3)
    // 1/5:價格 0.98 × (1 + 2/98 × 0.7)
    expect(s[1]!.value).toBeCloseTo(100 * 0.98 * (1 + (2 / 98) * 0.7), 8)
    expect(s[2]!.value).toBeLessThan(adj[2]!)
  })

  it('負的推算配息率視為 0,不產生負配息', () => {
    const s = afterTaxSeries(['a', 'b'], [100, 101], [100, 100.9], 0.3)
    expect(s[1]!.value).toBeCloseTo(101, 8)
  })

  it('回推 N 年報酬;資料不足為 null', () => {
    const series = [{ date: '2024-12-31', value: 100 }, { date: '2025-12-31', value: 110 }]
    expect(trailing(series, 1)!.total).toBeCloseTo(0.1, 12)
    expect(trailing(series, 3)).toBeNull()
  })
})
