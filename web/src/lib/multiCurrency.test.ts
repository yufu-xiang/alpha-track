import { describe, expect, it } from 'vitest'
import { globalPrices, toBaseCurrency } from './multiCurrency'
import { analyzePositions, type Transaction } from './portfolio'

const buy: Transaction = { id: 'b', type: 'buy', code: 'US:VT', date: '2026-01-02',
  shares: 10, price: 100, fee: 1, tax: 0, currency: 'USD', fxRate: 30 }

describe('我的組合的外幣換算(GLOBAL-01)', () => {
  it('原幣價格不變、美元升值 10%:台幣未實現報酬 10%(不計手續費)', () => {
    const { transactions } = toBaseCurrency([{ ...buy, fee: 0 }])
    const prices = globalPrices({ data_date: '2027-01-04', base_currency: 'TWD', fx_source: '',
      fx_last: { USD: { date: '2027-01-04', rate: 33 } },
      etfs: [{ id: 'US:VT', code: 'VT', market: 'US', currency: 'USD', name: 'VT', category: null, region: null,
        close: 100, last_date: '2027-01-04', data_start: '2008-06-26', twd_start: null,
        returns_local: {} as never, returns_twd: {} as never, quality: null }] })
    const [p] = analyzePositions(transactions, prices)
    expect(p!.returnRate).toBeCloseTo(0.1, 12)
    expect(p!.marketValue).toBeCloseTo(33_000, 8)
  })

  it('手續費以同一匯率換算;台股交易原樣通過', () => {
    const tw: Transaction = { id: 't', type: 'buy', code: '0050', date: '2026-01-02', shares: 1, price: 50, fee: 20, tax: 0 }
    const { transactions } = toBaseCurrency([buy, tw])
    expect(transactions[0]).toMatchObject({ price: 3000, fee: 30 })
    expect(transactions[1]).toBe(tw)
  })

  it('缺成交匯率的外幣交易列為待估值,不當 0、不用最新匯率回填', () => {
    const { transactions, unconverted } = toBaseCurrency([{ ...buy, fxRate: undefined }])
    expect(transactions).toEqual([])
    expect(unconverted).toHaveLength(1)
  })

  it('沒有匯率的全球 ETF 不給現價', () => {
    expect(globalPrices(null).size).toBe(0)
  })
})
