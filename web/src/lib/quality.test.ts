import { describe, expect, it } from 'vitest'
import { fixtureQuality } from '../data/fixture'
import { isExcluded, qualityBadge, visibleFlags } from './quality'

const warn = { type: 'large_move', level: 'warning' as const, message: '單日 +62%', date: '2026-03-09' }
const info = { type: 'missing_days', level: 'info' as const, message: '3 天無價格', date: null }
const critical = { type: 'suspected_split', level: 'critical' as const, message: '疑似分割', date: '2026-11-17' }

describe('資料品質', () => {
  it('只有 excluded 會被排除', () => {
    expect(isExcluded({ quality: fixtureQuality({ status: 'excluded' }) })).toBe(true)
    expect(isExcluded({ quality: fixtureQuality({ status: 'warning' }) })).toBe(false)
    expect(isExcluded({ quality: null })).toBe(false)
    expect(isExcluded({})).toBe(false)
  })

  it('info 不需要標記,critical 排在最前', () => {
    const q = fixtureQuality({ status: 'excluded', flags: [info, warn, critical] })
    expect(visibleFlags(q).map((f) => f.type)).toEqual(['suspected_split', 'large_move'])
    expect(qualityBadge(fixtureQuality({ flags: [info] }))).toBeNull()
  })

  it('徽章說明原因,待確認與提醒分開', () => {
    const badge = qualityBadge(fixtureQuality({ status: 'excluded', flags: [critical] }))!
    expect(badge.text).toBe('待確認')
    expect(badge.title).toContain('不列入名次')
    expect(badge.title).toContain('疑似分割')
    expect(qualityBadge(fixtureQuality({ status: 'warning', flags: [warn] }))!.tone).toBe('warn')
  })
})
