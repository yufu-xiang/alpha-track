import { describe, expect, it } from 'vitest'
import { convertSeries, globalSeries } from './fx'

describe('多幣別換算(計劃書 GLOBAL-01 驗收)', () => {
  it('原幣價格不變、美元兌台幣升值 10%:台幣報酬 10%', () => {
    const twd = convertSeries(
      [{ date: '2026-01-02', value: 100 }, { date: '2027-01-04', value: 100 }],
      [{ date: '2026-01-02', value: 30 }, { date: '2027-01-04', value: 33 }])
    expect(twd.at(-1)!.value / twd[0]!.value - 1).toBeCloseTo(0.1, 12)
  })

  it('用當天或之前最近一筆匯率,不用之後的;沒有匯率的日子待估值而非 0', () => {
    const twd = convertSeries(
      [{ date: '2026-01-01', value: 100 }, { date: '2026-01-03', value: 100 }],
      [{ date: '2026-01-02', value: 30 }, { date: '2026-01-05', value: 99 }])
    expect(twd).toEqual([{ date: '2026-01-03', value: 3000 }])
  })

  it('明細展開成原幣與台幣兩條序列', () => {
    const r = globalSeries({ series: { start: '2026-01-02', days: [0, 1], adj: [10, 11], fx: [30, 30] } })
    expect(r.local.map((p) => p.value)).toEqual([10, 11])
    expect(r.twd.map((p) => p.value)).toEqual([300, 330])
  })
})
