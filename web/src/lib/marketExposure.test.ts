import { describe, expect, it } from 'vitest'
import { classify, marketExposure, type ExposureAsset } from './marketExposure'

const a = (code: string, name: string, category: string | null, region: string | null = '台灣',
  lev = false, inv = false): ExposureAsset => ({ code, name, category, region, isLeveraged: lev, isInverse: inv })
const CASH = a('CASH', '現金', null, null)
const E0050 = a('0050', '元大台灣50', '市值型')
const L631 = a('00631L', '元大台灣50正2', '槓桿型', '台灣', true)
const R632 = a('00632R', '元大台灣50反1', '反向型', '台灣', false, true)
const B679 = a('00679B', '元大美債20年', '債券型', '美國')

describe('資產配置的市場曝險', () => {
  it('0050 50% + 現金 50% → 股票市場曝險 50%', () => {
    const r = marketExposure([{ ...E0050, weight: 0.5 }, { ...CASH, weight: 0.5 }])
    expect(r.net.equity).toBeCloseTo(0.5, 12)
    expect(r.net.cash).toBeCloseTo(0.5, 12)
    expect(r.equityByMarket.taiwan).toBeCloseTo(0.5, 12)
  })

  it('正 2 50% + 現金 50% → 100%;反 1 抵減', () => {
    expect(marketExposure([{ ...L631, weight: 0.5 }, { ...CASH, weight: 0.5 }]).net.equity).toBeCloseTo(1, 12)
    const r = marketExposure([{ ...E0050, weight: 0.7 }, { ...R632, weight: 0.3 }])
    expect(r.net.equity).toBeCloseTo(0.4, 12)
    expect(r.equityGross).toBeCloseTo(1, 12)
  })

  it('債券、商品、特別股、多資產分開計,不算進股票', () => {
    const r = marketExposure([
      { ...E0050, weight: 0.4 }, { ...B679, weight: 0.3 },
      { ...a('00635U', '期元大S&P黃金', '期貨信託', '全球'), weight: 0.1 },
      { ...a('00717', '富邦美國特別股', '特別股', '美國'), weight: 0.1 },
      { ...a('00981T', '平衡凱基雙核收息', '多資產', '台灣'), weight: 0.1 },
    ])
    for (const [k, v] of Object.entries({ equity: 0.4, bond: 0.3, commodity: 0.1, preferred: 0.1, mixed: 0.1 })) {
      expect(r.net[k as keyof typeof r.net]).toBeCloseTo(v, 12)
    }
  })

  it('槓桿/反向依標的歸類:美債正2 是債券、原油反1 是商品、反一也能辨識', () => {
    expect(classify(a('00680L', '元大美債20正2', '槓桿型', '美國', true))).toMatchObject({ assetClass: 'bond', multiplier: 2 })
    expect(classify(a('00673R', '期元大S&P原油反1', '反向型', '全球', false, true))).toMatchObject({ assetClass: 'commodity', multiplier: -1 })
    expect(classify(a('00664R', '國泰臺灣加權反一', '反向型', '台灣', false, true))).toMatchObject({ assetClass: 'equity', multiplier: -1 })
    expect(classify(a('00647L', '元大S&P500正2', '槓桿型', '美國', true))).toMatchObject({ assetClass: 'equity', multiplier: 2, market: 'overseas' })
  })

  it('主動式:D 結尾為債券、A 結尾為股票;複合地區為混合市場', () => {
    expect(classify(a('00980D', '主動聯博投等入息', '主動型', '全球')).assetClass).toBe('bond')
    expect(classify(a('00981A', '主動統一台股增長', '主動型', '台灣')).assetClass).toBe('equity')
    expect(classify(a('009828', '中信台日韓PCB', '產業型', '台灣、日本、南韓')).market).toBe('mixed')
  })

  it('比重不必剛好 100%,會正規化並回報合計', () => {
    const r = marketExposure([{ ...E0050, weight: 50 }, { ...CASH, weight: 50 }])
    expect(r.net.equity).toBeCloseTo(0.5, 12)
    expect(r.totalWeight).toBe(100)
  })
})
