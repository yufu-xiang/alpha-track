import { describe, expect, it } from 'vitest'
import {
  alignByDate, annualizedVolatility, cagr, daysBetween, drawdown, maxDrawdown,
  monthEnds, periodReturns, quantile, sharpe, toDated, totalReturn,
} from './analytics'

describe('共用計算基準(與 pipeline/metrics 同定義)', () => {
  it('總報酬與 CAGR:兩年翻倍是年化約 41.4%', () => {
    expect(totalReturn(100, 200)).toBe(1)
    expect(totalReturn(0, 200)).toBeNull()
    expect(cagr(1, 730.5)).toBeCloseTo(Math.SQRT2 - 1, 10)
    expect(cagr(0.1, 0)).toBeNull()
    expect(cagr(-1.5, 365)).toBeNull()
    expect(cagr(-1, 365)).toBe(-1)
  })

  it('最大回撤 100 → 80 → 100:−20%,並找到恢復點', () => {
    const r = drawdown([100, 90, 80, 95, 100, 101])!
    expect(r.maxDrawdown).toBeCloseTo(-0.2)
    expect([r.peakIndex, r.troughIndex, r.recoveryIndex]).toEqual([0, 2, 4])
  })

  it('沒回到前高就不能說已恢復', () => {
    expect(drawdown([100, 80, 99])!.recoveryIndex).toBeNull()
    expect(maxDrawdown([100, 110, 120])).toBe(0)
    expect(drawdown([])).toBeNull()
    expect(drawdown([100, 0])).toBeNull()
  })

  it('年化波動用樣本標準差', () => {
    // 報酬 +1%、−1% 交錯:樣本標準差 = 0.01 × sqrt(n/(n−1))
    const rets = [0.01, -0.01, 0.01, -0.01]
    expect(annualizedVolatility(rets, 252)).toBeCloseTo(0.01 * Math.sqrt(4 / 3) * Math.sqrt(252))
    expect(annualizedVolatility([0.01], 252)).toBeNull()
    expect(sharpe(0.1, 0.2, 0.02)).toBeCloseTo(0.4)
    expect(sharpe(0.1, 0, 0.02)).toBeNull()
  })

  it('期間報酬遇到非正價格回傳 null,不產生 Infinity', () => {
    const r = periodReturns([100, 110, 99])!
    expect(r[0]).toBeCloseTo(0.1)
    expect(r[1]).toBeCloseTo(-0.1)
    expect(periodReturns([100, 0, 99])).toBeNull()
  })

  it('序列展開與月底取樣', () => {
    const dated = toDated({ start: '2026-01-30', days: [0, 1, 4, 30], adj: [1, 2, 3, 4], close: [1, 2, 3, 4] })
    expect(dated.map((p) => p.date)).toEqual(['2026-01-30', '2026-01-31', '2026-02-03', '2026-03-01'])
    expect(monthEnds(dated).map((p) => p.value)).toEqual([2, 3, 4])
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365)
  })

  it('對齊只保留每條都有的日子,不補值', () => {
    const a = [{ date: '2026-01-01', value: 1 }, { date: '2026-01-02', value: 2 }]
    const b = [{ date: '2026-01-02', value: 5 }, { date: '2026-01-03', value: 6 }]
    expect(alignByDate([a, b])).toEqual({ dates: ['2026-01-02'], values: [[2], [5]] })
  })

  it('分位數線性內插', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([], 0.5)).toBeNull()
  })
})
