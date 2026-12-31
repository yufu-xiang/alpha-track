import { describe, expect, it } from 'vitest'
import { computePerformance, simulateBenchmark } from './performance'
import type { Transaction } from './portfolio'

let seq = 0
function tx(type: Transaction['type'], date: string, code: string, shares: number, price: number,
  fee = 0, tax = 0): Transaction {
  seq += 1
  return { id: `t${seq}`, type, date, code, shares, price, fee, tax }
}
const dep = (date: string, amount: number) => tx('deposit', date, 'CASH', 0, amount)

function run(txs: Transaction[], closes: Record<string, [string, number][]>, asOf: string) {
  const map = new Map(Object.entries(closes).map(([c, s]) => [c, s.map(([date, value]) => ({ date, value }))]))
  const out = computePerformance(txs, map, asOf)
  if (!out.ok) throw new Error(out.error)
  return out.result
}

describe('個人投資績效(計劃書 PERF-01 驗收)', () => {
  it('年初投入 100、一年後 110、期間無外部現金流:XIRR 與 TWR 約 10%', () => {
    const r = run([dep('2025-01-02', 100), tx('buy', '2025-01-02', 'A', 10, 10)],
      { A: [['2025-01-02', 10], ['2026-01-02', 11]] }, '2026-01-02')
    expect(r.mode).toBe('ledger')
    expect(r.twrTotal).toBeCloseTo(0.1, 10)
    expect(r.xirr).toBeCloseTo(0.1, 3)
    expect(r.totalAssets).toBeCloseTo(110, 8)
  })

  it('無報酬期間新增現金 50:總資產增加,但 TWR 不增加', () => {
    const r = run([dep('2025-01-02', 100), tx('buy', '2025-01-02', 'A', 10, 10), dep('2025-06-02', 50)],
      { A: [['2025-01-02', 10]] }, '2025-12-31')
    expect(r.totalAssets).toBeCloseTo(150, 8)
    expect(r.netInvested).toBe(150)
    expect(r.twrTotal).toBeCloseTo(0, 10)
  })

  it('賣出變現未提領、配息進現金:都不是外部現金流', () => {
    const r = run([
      dep('2025-01-02', 100), tx('buy', '2025-01-02', 'A', 10, 10),
      tx('dividend', '2025-03-03', 'A', 10, 0.5), tx('sell', '2025-06-02', 'A', 10, 10),
    ], { A: [['2025-01-02', 10]] }, '2025-12-31')
    expect(r.flows).toEqual([{ date: '2025-01-02', amount: 100 }])
    expect(r.netInvested).toBe(100)
    expect(r.totalAssets).toBeCloseTo(105, 8)     // 現金 100 + 配息 5
    expect(r.twrTotal).toBeCloseTo(0.05, 10)
  })

  it('分割不會憑空變出價值', () => {
    // 1:4 分割:最新尺度的收盤在分割前為 2.5(當時實際 10),之後 2.5
    const r = run([
      dep('2025-01-02', 100), tx('buy', '2025-01-02', 'A', 10, 10),
      tx('split', '2025-06-02', 'A', 0, 4),
    ], { A: [['2025-01-02', 2.5], ['2025-06-02', 2.5]] }, '2025-12-31')
    for (const p of r.points) expect(p.assets).toBeCloseTo(100, 8)
    expect(r.twrTotal).toBeCloseTo(0, 10)
  })

  it('手續費與交易稅會降低資產', () => {
    const r = run([
      dep('2025-01-02', 1000), tx('buy', '2025-01-02', 'A', 10, 10, 20),
      tx('sell', '2025-06-02', 'A', 10, 10, 20, 3),
    ], { A: [['2025-01-02', 10]] }, '2025-12-31')
    expect(r.totalAssets).toBeCloseTo(1000 - 20 - 20 - 3, 8)
    expect(r.fees).toBe(40)
    expect(r.taxes).toBe(3)
    expect(r.twrTotal).toBeLessThan(0)
  })

  it('沒有記錄存提款時改用估算模式:買進視為投入', () => {
    const r = run([tx('buy', '2025-01-02', 'A', 10, 10), tx('buy', '2025-06-02', 'A', 10, 10)],
      { A: [['2025-01-02', 10], ['2025-12-31', 12]] }, '2025-12-31')
    expect(r.mode).toBe('implied')
    expect(r.netInvested).toBe(200)
    expect(r.totalAssets).toBeCloseTo(240, 8)
    expect(r.twrTotal).toBeCloseTo(0.2, 10)
  })

  it('現金為負時標記帳本可能漏記存入', () => {
    const r = run([dep('2025-01-02', 50), tx('buy', '2025-01-02', 'A', 10, 10)],
      { A: [['2025-01-02', 10]] }, '2025-03-31')
    expect(r.negativeCash).toBe(true)
  })

  it('缺價時明說無法重建,不顯示假值', () => {
    const out = computePerformance([tx('buy', '2020-01-02', 'A', 1, 10)],
      new Map([['A', [{ date: '2024-01-02', value: 10 }]]]), '2025-01-02')
    expect(out.ok).toBe(false)
  })

  it('年度報酬依年底切開', () => {
    const r = run([dep('2024-01-02', 100), tx('buy', '2024-01-02', 'A', 10, 10)],
      { A: [['2024-01-02', 10], ['2024-12-31', 11], ['2025-12-31', 12.1]] }, '2025-12-31')
    expect(r.annual.map((a) => a.year)).toEqual([2024, 2025])
    expect(r.annual[0]!.twr).toBeCloseTo(0.1, 10)
    expect(r.annual[1]!.twr).toBeCloseTo(0.1, 10)
  })

  it('基準模擬使用相同的現金流日期與金額', () => {
    const sim = simulateBenchmark(
      [{ date: '2025-01-02', amount: 100 }, { date: '2025-07-01', amount: 100 }],
      [{ date: '2025-01-02', value: 10 }, { date: '2025-07-01', value: 20 }, { date: '2025-12-31', value: 20 }],
      '2025-12-31')!
    expect(sim.finalValue).toBeCloseTo(300, 8)    // 10 單位 + 5 單位,各值 20
    expect(sim.twrTotal).toBeCloseTo(1, 10)
    expect(sim.shortfall).toBe(false)
  })
})
