import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_FEE_CONFIG } from './fees'
import { loadPlans, planProgress, savePlans, suggestPurchases, type InvestmentPlan } from './plan'
import type { Transaction } from './portfolio'

const plan: InvestmentPlan = {
  id: 'p', name: '退休', monthlyAmount: 20_000, startMonth: '2026-11', dayOfMonth: 5,
  targetAmount: null, targetDate: null, allocations: { '0050': 0.6, '00679B': 0.4 },
}
const dep = (date: string, amount: number): Transaction =>
  ({ id: date, type: 'deposit', code: 'CASH', date, shares: 0, price: amount, fee: 0, tax: 0 })

describe('定期投資計畫(計劃書 PLAN-01 驗收)', () => {
  beforeEach(() => localStorage.clear())

  it('計畫每月 20,000、實際外部投入 15,000 → 完成率 75%', () => {
    const r = planProgress(plan, [dep('2026-12-05', 15_000)], '2026-12')
    const dec = r.months.find((m) => m.month === '2026-12')!
    expect(dec.completion).toBe(0.75)
    expect(dec.shortfall).toBe(5_000)
    expect(r.mode).toBe('ledger')
    expect(r.yearPlanned).toBe(40_000)
    expect(r.yearActual).toBe(15_000)
  })

  it('修改計畫不改動已完成的交易', () => {
    const txs = [dep('2026-12-05', 15_000)]
    const before = JSON.stringify(txs)
    planProgress({ ...plan, monthlyAmount: 30_000 }, txs, '2026-12')
    expect(JSON.stringify(txs)).toBe(before)
  })

  it('沒有存提款紀錄時以買進估算,並標示模式', () => {
    const r = planProgress(plan, [{ id: 'b', type: 'buy', code: '0050', date: '2026-12-05',
      shares: 10, price: 1000, fee: 20, tax: 0 }], '2026-12')
    expect(r.mode).toBe('implied')
    expect(r.months.at(-1)!.actual).toBe(10_020)
  })

  it('依目標比重試算整股買進,含手續費不超過預算', () => {
    const s = suggestPurchases(20_000, plan.allocations, new Map(), new Map([['0050', 200], ['00679B', 30]]),
      'target', DEFAULT_FEE_CONFIG, true)
    for (const x of s) {
      expect(Number.isInteger(x.shares)).toBe(true)
      expect(x.amount + x.fee).toBeLessThanOrEqual(x.budget + 1e-9)
    }
    expect(s.find((x) => x.code === '0050')!.shares).toBe(59)
  })

  it('補足低配:先投向缺口', () => {
    const s = suggestPurchases(10_000, { A: 0.5, B: 0.5 }, new Map([['A', 60_000], ['B', 40_000]]),
      new Map([['A', 1], ['B', 1]]), 'underweight', { ...DEFAULT_FEE_CONFIG, minCommission: 0, commissionRate: 0 }, false)
    expect(s.map((x) => x.code)).toEqual(['B'])
    expect(s[0]!.amount).toBeCloseTo(10_000, 6)
  })

  it('計畫存取版本化,壞資料略過', () => {
    expect(savePlans([plan])).toBe(true)
    expect(loadPlans()).toEqual([plan])
    localStorage.setItem('alpha-track:plans', JSON.stringify({ version: 1, plans: [{ ...plan, dayOfMonth: 31 }] }))
    expect(loadPlans()).toEqual([])
  })
})
