import { beforeEach, describe, expect, it } from 'vitest'
import { loadSavedBacktests, saveBacktests, type BacktestDraft } from './backtestStore'

const draft: BacktestDraft = {
  strategies: [{ name: 'A', allocations: [{ code: '0050', weightPct: 100 }],
    rebalance: 'annual', contribution: 'target' }],
  initial: 100000, monthly: 10000, startMonth: '', endMonth: '2026-12',
  dividends: 'reinvest', feeRatePct: 0.1425, minFee: 20, sellTaxPct: 0.1,
}

describe('回測設定保存', () => {
  beforeEach(() => localStorage.clear())

  it('來回存取,且不寫入交易帳本的鍵', () => {
    expect(saveBacktests([{ id: '1', name: '全市場', savedAt: '2026-12-31', draft }])).toBe(true)
    expect(loadSavedBacktests()).toHaveLength(1)
    expect(localStorage.getItem('alpha-track:portfolio')).toBeNull()
    expect(JSON.parse(localStorage.getItem('alpha-track:backtests')!).version).toBe(1)
  })

  it('壞掉的單筆被略過,其他保留', () => {
    localStorage.setItem('alpha-track:backtests', JSON.stringify({ version: 1, items: [
      { id: '1', name: 'ok', savedAt: 'x', draft },
      { id: '2', name: 'bad', savedAt: 'x', draft: { ...draft, dividends: 'spend' } },
    ] }))
    expect(loadSavedBacktests().map((x) => x.id)).toEqual(['1'])
  })

  it('無效 JSON 回傳空清單', () => {
    localStorage.setItem('alpha-track:backtests', '{')
    expect(loadSavedBacktests()).toEqual([])
  })
})
