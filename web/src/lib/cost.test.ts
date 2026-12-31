import { describe, expect, it } from 'vitest'
import { compareCosts, sensitivity, simulateCost } from './cost'

const input = { initial: 1_000_000, monthly: 10_000, grossReturn: 0.07, years: 30 }

describe('長期投資成本(計劃書 COST-01 驗收)', () => {
  it('兩組費率與其他假設完全一致時結果一致', () => {
    const r = compareCosts(input, { annualFee: 0.005, entryFee: 0 }, { annualFee: 0.005, entryFee: 0 })
    expect(r.finalGap).toBe(0)
    expect(r.a.finalValue).toBe(r.b.finalValue)
  })

  it('費用較低、資產為正時,期末資產不低於高費用方案', () => {
    const r = compareCosts(input, { annualFee: 0.0085, entryFee: 0 }, { annualFee: 0.0003, entryFee: 0 })
    expect(r.finalGap).toBeGreaterThan(0)
    expect(r.opportunityCost).toBeGreaterThan(0)   // 被扣走的錢原本會繼續複利
    const s = sensitivity(input, [0.001, 0.005, 0.01])
    expect(s[0]!.finalValue).toBeGreaterThan(s[1]!.finalValue)
    expect(s[1]!.finalValue).toBeGreaterThan(s[2]!.finalValue)
  })

  it('無費用、無新增投入時與複利公式相符', () => {
    const r = simulateCost({ initial: 100, monthly: 0, grossReturn: 0.06, years: 10 }, { annualFee: 0, entryFee: 0 })
    expect(r.finalValue).toBeCloseTo(100 * 1.06 ** 10, 8)
    expect(r.path).toHaveLength(11)
  })

  it('年費率 1%、零報酬:一年後剩 99%', () => {
    const r = simulateCost({ initial: 100, monthly: 0, grossReturn: 0, years: 1 }, { annualFee: 0.01, entryFee: 0 })
    expect(r.finalValue).toBeCloseTo(99, 8)
    expect(r.annualFeesPaid).toBeCloseTo(1, 8)
  })

  it('投入時的一次性費用只在投入當下扣', () => {
    const r = simulateCost({ initial: 100, monthly: 0, grossReturn: 0, years: 1 }, { annualFee: 0, entryFee: 0.01 })
    expect(r.finalValue).toBeCloseTo(99, 10)
    expect(r.entryFeesPaid).toBeCloseTo(1, 10)
    expect(r.invested).toBe(100)
  })
})
