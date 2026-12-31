import { describe, expect, it } from 'vitest'
import { concentrated, lookThrough, type ExposureEtf } from './exposure'

const etf = (code: string, weight: number, items: [string, number | null][] | null,
  region: string | null = '台灣', category: string | null = '市值型'): ExposureEtf => ({
  code, name: code, weight, region, category,
  holdings: items === null ? null : { year_month: '202611',
    items: items.map(([c, w]) => ({ code: c, name: `名稱${c}`, weight: w })) },
})

describe('穿透式分析(計劃書 EXP-01 驗收)', () => {
  it('50% A、50% B;某成分股在 A/B 各占 40%/20% → 穿透後 30%', () => {
    const r = lookThrough([etf('A', 0.5, [['2330', 0.4]]), etf('B', 0.5, [['2330', 0.2]])])
    expect(r.securities[0]!.code).toBe('2330')
    expect(r.securities[0]!.weight).toBeCloseTo(0.3, 12)
    expect(r.securities[0]!.via).toEqual({ A: 0.2, B: 0.1 })
  })

  it('已知與未知合計為整個組合,未知不按比例灌入', () => {
    const r = lookThrough([etf('A', 0.5, [['2330', 0.4], ['2317', 0.1]]), etf('B', 0.5, null, '美國', '債券型')])
    expect(r.known).toBeCloseTo(0.25, 12)
    expect(r.unknown).toBeCloseTo(0.75, 12)
    expect(r.known + r.unknown).toBeCloseTo(1, 12)
    expect(r.noHoldings).toEqual([{ code: 'B', weight: 0.5 }])
  })

  it('缺持股來源時顯示覆蓋率,不產生假持股', () => {
    const r = lookThrough([etf('B', 1, null)])
    expect(r.securities).toEqual([])
    expect(r.known).toBe(0)
  })

  it('只用證券代號合併,不用名稱;權重不明的成分股不當 0', () => {
    const r = lookThrough([etf('A', 1, [['2330', 0.3], ['', 0.1], ['9999', null]])])
    expect(r.securities.map((s) => s.code)).toEqual(['2330'])
    expect(r.known).toBeCloseTo(0.3, 12)
  })

  it('地區與分類為 ETF 層級,權重合計 100%;可追溯資料月份', () => {
    const r = lookThrough([etf('A', 3, [['2330', 0.5]]), etf('B', 1, null, null, null)])
    expect(r.byRegion).toEqual([{ label: '台灣', weight: 0.75 }, { label: '未知', weight: 0.25 }])
    expect(r.asOf).toEqual({ A: '202611', B: null })
  })

  it('集中度提示依使用者門檻', () => {
    const r = lookThrough([etf('A', 1, [['2330', 0.5], ['2317', 0.05]])])
    expect(concentrated(r, 0.1).map((s) => s.code)).toEqual(['2330'])
  })
})
