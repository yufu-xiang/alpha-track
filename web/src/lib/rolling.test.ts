import { describe, expect, it } from 'vitest'
import { histogram, matchWindows, rollingStats, rollingWindows } from './rolling'

/** 自 2010-01 起每月一點,每月固定成長 g。 */
function monthly(n: number, g: number, start = 2010): { date: string; value: number }[] {
  return Array.from({ length: n }, (_, i) => {
    const y = start + Math.floor(i / 12)
    const m = (i % 12) + 1
    return { date: `${y}-${String(m).padStart(2, '0')}-28`, value: 100 * (1 + g) ** i }
  })
}

describe('滾動報酬(計劃書 ROLL-01 驗收)', () => {
  it('恆定報酬:每個完整窗口的報酬都相同', () => {
    const w = rollingWindows(monthly(61, 0.01), 3)
    expect(w).toHaveLength(61 - 36)
    for (const x of w) expect(x.total).toBeCloseTo(1.01 ** 36 - 1, 10)
    const ann = w.map((x) => x.annualized!)
    expect(Math.max(...ann) - Math.min(...ann)).toBeLessThan(0.002)  // 只差在月底日數
  })

  it('資料不足一個完整窗口:零樣本,不是 0% 報酬', () => {
    const w = rollingWindows(monthly(36, 0.01), 3)
    expect(w).toEqual([])
    const s = rollingStats(w)
    expect(s.count).toBe(0)
    expect(s.median).toBeNull()
    expect(s.positiveShare).toBeNull()
  })

  it('起訖與樣本數可人工核對', () => {
    const w = rollingWindows(monthly(14, 0), 1)
    expect(w.map((x) => [x.start, x.end])).toEqual([
      ['2010-01-28', '2011-01-28'], ['2010-02-28', '2011-02-28'],
    ])
  })

  it('統計:最佳、最差、中位數、正報酬比例', () => {
    const series = [100, 110, 99, 120, 90].map((value, i) => ({
      date: `2020-${String(i + 1).padStart(2, '0')}-28`, value,
    }))
    // 用 1/12 年的窗口驗統計邏輯(年化不重要,看排序)
    const w = rollingWindows(series, 1 / 12)
    const s = rollingStats(w)
    expect(s.count).toBe(4)
    expect(s.best!.start).toBe('2020-03-28')    // 99 → 120
    expect(s.worst!.start).toBe('2020-04-28')   // 120 → 90
    expect(s.positiveShare).toBe(0.5)
  })

  it('基準窗口以相同起訖月份對齊,缺的為 null', () => {
    const t = rollingWindows(monthly(26, 0.01), 1)
    const b = rollingWindows(monthly(20, 0.005, 2010), 1)
    const matched = matchWindows(t, b)
    expect(matched.filter(Boolean)).toHaveLength(b.length)
    expect(matched.at(-1)).toBeNull()
  })

  it('直方圖分箱數量正確,總數不變', () => {
    const h = histogram([0, 0.1, 0.2, 0.3, 0.4], 2)
    expect(h.map((x) => x.count)).toEqual([2, 3])
    expect(histogram([], 3)).toEqual([])
  })
})
