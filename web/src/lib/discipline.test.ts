import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_FEE_CONFIG } from './fees'
import {
  computeReminders, DEFAULT_DISCIPLINE, driftOf, loadDiscipline, rebalancePreview, reviewDue,
  saveDiscipline, taipeiToday,
} from './discipline'

const state = { done: {}, snoozed: {} }

describe('投資紀律與再平衡(計劃書 DISC-01 驗收)', () => {
  beforeEach(() => localStorage.clear())

  it('目標 60%、實際 67%、絕對門檻 5 個百分點 → 顯示偏離 7 個百分點', () => {
    const r = computeReminders({ rows: [{ code: '0050', weight: 0.67, target: 0.6 }],
      settings: { ...DEFAULT_DISCIPLINE, driftAbs: 0.05, lastReviewed: '2026-12-01' },
      today: '2026-12-31', state })
    expect(r).toHaveLength(1)
    expect(r[0]!.title).toContain('+7.0 個百分點')
    expect(r[0]!.detail).not.toMatch(/賣出|買進 \d/)       // 只提供檢視,不下指令
  })

  it('絕對與相對門檻分開判斷', () => {
    expect(driftOf({ code: 'A', weight: 0.15, target: 0.1 })).toEqual({ abs: expect.closeTo(0.05), rel: expect.closeTo(0.5) })
    const settings = { ...DEFAULT_DISCIPLINE, driftAbs: null, driftRel: 0.25, lastReviewed: '2026-12-01' }
    const r = computeReminders({ rows: [{ code: 'A', weight: 0.13, target: 0.1 }], settings, today: '2026-12-31', state })
    expect(r.map((x) => x.kind)).toEqual(['drift'])
  })

  it('提醒去重:已完成的同期提醒不再出現;稍後提醒到期才出現', () => {
    const args = { rows: [{ code: 'A', weight: 0.7, target: 0.6 }],
      settings: { ...DEFAULT_DISCIPLINE, lastReviewed: '2026-12-01' }, today: '2026-12-31' }
    const id = computeReminders({ ...args, state })[0]!.id
    expect(computeReminders({ ...args, state: { done: { [id]: true }, snoozed: {} } })).toEqual([])
    expect(computeReminders({ ...args, state: { done: {}, snoozed: { [id]: '2027-01-05' } } })).toEqual([])
  })

  it('計畫投入不足在投入日之後才提醒', () => {
    const base = { rows: [], settings: { ...DEFAULT_DISCIPLINE, lastReviewed: '2026-12-01' }, state }
    const plan = { name: '退休', shortfall: 5000, dayOfMonth: 20 }
    expect(computeReminders({ ...base, plan, today: '2026-12-10' })).toEqual([])
    expect(computeReminders({ ...base, plan, today: '2026-12-21' })[0]!.kind).toBe('plan')
  })

  it('定期檢視與台北時區', () => {
    expect(reviewDue({ ...DEFAULT_DISCIPLINE, lastReviewed: '2026-09-30', reviewEveryMonths: 3 }, '2026-12-31')).toBe('2026-12-30')
    expect(reviewDue({ ...DEFAULT_DISCIPLINE, lastReviewed: '2026-10-31', reviewEveryMonths: 3 }, '2026-12-31')).toBeNull()
    // UTC 12/31 18:00 = 台北 1/1 02:00:跨月要以台北判斷
    expect(taipeiToday(new Date('2026-12-31T18:00:00Z'))).toBe('2027-01-01')
  })

  it('再平衡預覽:新資金模式不賣出;完整模式賣超配、買低配;成本計入', () => {
    const holdings = [
      { code: 'A', shares: 670, price: 100, category: '市值型', isLeveraged: false, isInverse: false },
      { code: 'B', shares: 330, price: 100, category: '市值型', isLeveraged: false, isInverse: false },
    ]
    const targets = { A: 0.6, B: 0.4 }
    const nm = rebalancePreview({ holdings, targets, cash: 0, newMoney: 10_000, mode: 'new-money',
      fees: DEFAULT_FEE_CONFIG, date: '2026-12-31' })
    expect(nm.trades.every((t) => t.side === 'buy')).toBe(true)
    expect(nm.cashLeft).toBeGreaterThanOrEqual(0)
    const full = rebalancePreview({ holdings, targets, cash: 0, newMoney: 0, mode: 'full',
      fees: DEFAULT_FEE_CONFIG, date: '2026-12-31' })
    expect(full.trades.find((t) => t.code === 'A')!.side).toBe('sell')
    expect(full.after.A).toBeCloseTo(0.6, 2)
    expect(full.costs).toBeGreaterThan(0)
    expect(full.before.A).toBeCloseTo(0.67, 10)
  })

  it('設定存取', () => {
    saveDiscipline({ ...DEFAULT_DISCIPLINE, driftAbs: 0.03 }, state)
    expect(loadDiscipline().settings.driftAbs).toBe(0.03)
  })
})
