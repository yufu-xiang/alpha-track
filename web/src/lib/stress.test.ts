import { describe, expect, it } from 'vitest'
import { stressTest } from './stress'

const s = (pairs: [string, number][]) => pairs.map(([date, value]) => ({ date, value }))

describe('歷史壓力測試(計劃書 STRESS-01 驗收)', () => {
  it('100 → 80 → 100:最大回撤 −20%,正確顯示恢復日期', () => {
    const series = new Map([['A', s([['2020-01-02', 100], ['2020-02-03', 90], ['2020-03-02', 80],
      ['2020-04-01', 90], ['2020-05-04', 100], ['2020-06-01', 105]])]])
    const r = stressTest({ name: 'A', allocations: [{ code: 'A', weight: 1 }] }, series, '2020-01-02', '2020-12-31')
    expect(r.maxDrawdown).toBeCloseTo(-0.2, 12)
    expect(r.peakDate).toBe('2020-01-02')
    expect(r.troughDate).toBe('2020-03-02')
    expect(r.recoveryDate).toBe('2020-05-04')
    expect(r.troughToRecoveryDays).toBe(63)
  })

  it('未恢復時不得宣稱在期末恢復', () => {
    const series = new Map([['A', s([['2020-01-02', 100], ['2020-03-02', 80], ['2020-12-31', 95]])]])
    const r = stressTest({ name: 'A', allocations: [{ code: 'A', weight: 1 }] }, series, '2020-01-02', '2020-12-31')
    expect(r.recoveryDate).toBeNull()
    expect(r.troughToRecoveryDays).toBeNull()
  })

  it('恢復可以發生在觀察區間之後', () => {
    const series = new Map([['A', s([['2020-01-02', 100], ['2020-03-02', 80], ['2020-12-31', 95], ['2021-02-01', 101]])]])
    const r = stressTest({ name: 'A', allocations: [{ code: 'A', weight: 1 }] }, series, '2020-01-02', '2020-12-31')
    expect(r.recoveryDate).toBe('2021-02-01')
    expect(r.endDate).toBe('2020-12-31')
  })

  it('區間開始時尚未成立的 ETF 不回填', () => {
    const series = new Map([['A', s([['2021-01-04', 100], ['2021-02-01', 90]])]])
    const r = stressTest({ name: 'A', allocations: [{ code: 'A', weight: 1 }] }, series, '2020-01-02', '2020-12-31')
    expect(r.available).toBe(false)
    expect(r.reason).toMatch(/不以其他資料回填/)
  })

  it('股債組合買進持有,權重隨價格漂移', () => {
    const series = new Map([
      ['S', s([['2020-01-02', 100], ['2020-03-02', 50], ['2020-06-01', 100]])],
      ['B', s([['2020-01-02', 100], ['2020-03-02', 110], ['2020-06-01', 110]])],
    ])
    const r = stressTest({ name: '6040', allocations: [{ code: 'S', weight: 0.6 }, { code: 'B', weight: 0.4 }] },
      series, '2020-01-02', '2020-12-31')
    // 3/2:0.6×0.5 + 0.4×1.1 = 0.74
    expect(r.maxDrawdown).toBeCloseTo(-0.26, 12)
    expect(r.totalReturn).toBeCloseTo(0.04, 12)
  })
})
