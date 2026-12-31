import { describe, expect, it } from 'vitest'
import { tracking } from './tracking'

const d = (values: number[]) => values.map((value, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, value }))

describe('追蹤差異與追蹤誤差(計劃書 IDX-01 驗收)', () => {
  const base = { etfBasis: 'total_return', indexBasis: 'total_return', periodsPerYear: 252 } as const

  it('ETF 與指數完全一致:TD 與 TE 皆為 0', () => {
    const r = tracking({ ...base, etf: d([100, 101, 99, 102]), index: d([200, 202, 198, 204]) })!
    expect(r.trackingDifference).toBeCloseTo(0, 12)
    expect(r.trackingError).toBeCloseTo(0, 12)
  })

  it('每期固定落後、報酬差不變:TE 為 0,TD 不為 0', () => {
    const index = [0, 1, 2, 3].map((i) => 100 * 1.02 ** i)
    const etf = [0, 1, 2, 3].map((i) => 100 * 1.019 ** i)     // 每期 1.9% vs 2%
    const r = tracking({ ...base, etf: d(etf), index: d(index) })!
    expect(r.trackingError).toBeCloseTo(0, 10)
    expect(r.trackingDifference).toBeLessThan(0)
  })

  it('口徑不同時不計算', () => {
    expect(tracking({ ...base, indexBasis: 'price', etf: d([1, 2]), index: d([1, 2]) })).toBeNull()
  })

  it('只用共同日期', () => {
    const r = tracking({ ...base, etf: d([100, 110, 121]), index: d([100, 110]) })!
    expect(r.observations).toBe(2)
    expect(r.to).toBe('2026-01-02')
  })
})
