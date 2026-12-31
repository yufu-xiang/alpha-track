import { describe, expect, it } from 'vitest'
import {
  affordable, CASH, commonMonths, runBacktest, toCsv, validateConfig, withSharpe,
  type AssetData, type BacktestConfig,
} from './backtest'

/** 每月一點的序列。closes 與 adj 相同,除非另外指定。 */
function asset(code: string, closes: number[], opts: {
  start?: string; adj?: number[]; dividends?: AssetData['dividends']
} = {}): AssetData {
  const [y0, m0] = (opts.start ?? '2020-01').split('-').map(Number) as [number, number]
  return {
    code,
    prices: closes.map((close, i) => {
      const m = m0 - 1 + i
      const month = `${y0 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`
      return { date: `${month}-28`, close, adj: opts.adj?.[i] ?? close }
    }),
    dividends: opts.dividends ?? [],
  }
}

const ZERO_FEES = { feeRate: 0, minFee: 0, sellTaxRate: 0 }

function config(over: Partial<BacktestConfig> = {}): BacktestConfig {
  return {
    allocations: [{ code: 'A', weight: 1 }],
    initial: 100_000, monthly: 0, startMonth: null, endMonth: null,
    rebalance: 'none', contribution: 'target', dividends: 'reinvest',
    ...ZERO_FEES, ...over,
  }
}

function run(c: BacktestConfig, data: AssetData[]) {
  const out = runBacktest(c, data)
  if (!out.ok) throw new Error(out.error)
  return out.result
}

describe('回測引擎(計劃書 BT-01 驗收案例)', () => {
  it('單一 ETF、零投入、零費用:結果等於同口徑的 ETF 總報酬', () => {
    const a = asset('A', [50, 48, 52, 55], { adj: [100, 97, 106, 113] })
    const r = run(config(), [a])
    expect(r.twrTotal).toBeCloseTo(113 / 100 - 1, 10)
    expect(r.finalValue).toBeCloseTo(113_000, 6)
    expect(r.netGain).toBeCloseTo(13_000, 6)
  })

  it('兩資產各 50%,一檔漲 10%、另一檔不變,不再平衡:總報酬 5%、權重 55/105 與 50/105', () => {
    const r = run(config({
      allocations: [{ code: 'A', weight: 0.5 }, { code: 'B', weight: 0.5 }],
    }), [asset('A', [10, 11]), asset('B', [20, 20])])
    expect(r.twrTotal).toBeCloseTo(0.05, 10)
    const w = r.points.at(-1)!.weights
    expect(w.A).toBeCloseTo(55 / 105, 10)
    expect(w.B).toBeCloseTo(50 / 105, 10)
  })

  it('再平衡月份之後權重回到目標', () => {
    const r = run(config({
      allocations: [{ code: 'A', weight: 0.6 }, { code: 'B', weight: 0.4 }],
      rebalance: 'monthly',
    }), [asset('A', [10, 15, 12]), asset('B', [10, 9, 11])])
    for (const p of r.points) {
      expect(p.weights.A).toBeCloseTo(0.6, 10)
      expect(p.weights.B).toBeCloseTo(0.4, 10)
    }
    expect(r.trades.some((t) => t.reason === 'rebalance' && t.side === 'sell')).toBe(true)
  })

  it('有費用時再平衡後的權重只有合理誤差,且費用不重複扣除', () => {
    const fees = { feeRate: 0.001425, minFee: 20, sellTaxRate: 0.001 }
    const r = run(config({
      allocations: [{ code: 'A', weight: 0.5 }, { code: 'B', weight: 0.5 }],
      rebalance: 'monthly', ...fees,
    }), [asset('A', [10, 13]), asset('B', [10, 10])])
    expect(Math.abs(r.points[1]!.weights.A! - 0.5)).toBeLessThan(0.002)
    const tradeFees = r.trades.reduce((s, t) => s + t.fee, 0)
    const tradeTaxes = r.trades.reduce((s, t) => s + t.tax, 0)
    expect(r.fees).toBeCloseTo(tradeFees, 8)
    expect(r.taxes).toBeCloseTo(tradeTaxes, 8)
    // 會計恆等式:第一個月的資產 = 投入本金 − 當月的費用與稅(費用只扣一次)
    const firstMonthCosts = r.trades.filter((t) => t.date === r.points[0]!.date)
      .reduce((sum, t) => sum + t.fee + t.tax, 0)
    expect(r.points[0]!.value).toBeCloseTo(100_000 - firstMonthCosts, 6)
  })

  it('外部投入不被當成獲利:價格不動時 TWR 為 0,總資產卻增加', () => {
    const r = run(config({ monthly: 10_000 }), [asset('A', [10, 10, 10, 10])])
    expect(r.twrTotal).toBeCloseTo(0, 10)
    expect(r.finalValue).toBeCloseTo(130_000, 6)
    expect(r.invested).toBe(130_000)
    expect(r.netGain).toBeCloseTo(0, 6)
    expect(r.maxDrawdown).toBe(0)
  })

  it('初始本金為 0、只有定期投入時也能算出 TWR(每月投入自第二個月起)', () => {
    const r = run(config({ initial: 0, monthly: 1_000 }), [asset('A', [10, 10, 11])])
    expect(r.invested).toBe(2_000)
    expect(r.twrTotal).toBeCloseTo(0.1, 10)
  })

  it('保留現金模式:配息進現金、不自動再投入;再投入模式用還原價', () => {
    const a = asset('A', [100, 98, 98], {
      adj: [100, 100, 100],
      dividends: [{ exDate: '2020-02-10', amount: 2 }],
    })
    const cash = run(config({ dividends: 'cash' }), [a])
    expect(cash.dividendsReceived).toBeCloseTo(2_000, 6)
    expect(cash.finalCash).toBeCloseTo(2_000, 6)
    expect(cash.finalValue).toBeCloseTo(100_000, 6)
    const reinvest = run(config(), [a])
    expect(reinvest.finalValue).toBeCloseTo(100_000, 6)
    expect(reinvest.dividendsReceived).toBe(0)
  })

  it('新資金優先補足低配部位', () => {
    const r = run(config({
      allocations: [{ code: 'A', weight: 0.5 }, { code: 'B', weight: 0.5 }],
      initial: 100, monthly: 20, contribution: 'underweight',
    }), [asset('A', [10, 12]), asset('B', [10, 10])])
    // 月底 A 值 60、B 值 50,新資金 20 → 總 130,目標各 65:B 缺 15、A 缺 5
    const buys = r.trades.filter((t) => t.reason === 'contribution')
    const byCode = Object.fromEntries(buys.map((t) => [t.code, t.amount]))
    expect(byCode.B).toBeCloseTo(15, 8)
    expect(byCode.A).toBeCloseTo(5, 8)
  })

  it('現金部位保留為現金、不計息', () => {
    const r = run(config({
      allocations: [{ code: 'A', weight: 0.8 }, { code: CASH, weight: 0.2 }],
    }), [asset('A', [10, 20])])
    expect(r.points[0]!.cash).toBeCloseTo(20_000, 6)
    expect(r.finalValue).toBeCloseTo(180_000, 6)
  })

  it('XIRR 使用實際投入日期:一年賺 10% 約為 10%', () => {
    const a = asset('A', Array.from({ length: 13 }, (_, i) => 100 + (10 * i) / 12))
    const r = run(config(), [a])
    expect(r.xirr).toBeCloseTo(0.1, 2)
    expect(r.twrCagr).toBeCloseTo(0.1, 2)
    const s = withSharpe(r, 0.015).sharpe
    expect(s === null || Number.isFinite(s)).toBe(true)
  })
})

describe('資料與輸入檢查', () => {
  it('配置合計必須為 100%,不自動調整', () => {
    expect(validateConfig(config({ allocations: [{ code: 'A', weight: 0.6 }] })))
      .toMatch(/合計必須為 100%/)
    expect(validateConfig(config({ allocations: [{ code: 'A', weight: 0.5 }, { code: 'A', weight: 0.5 }] })))
      .toMatch(/重複/)
    expect(validateConfig(config({ allocations: [{ code: CASH, weight: 1 }] }))).toMatch(/ETF/)
    expect(validateConfig(config({ initial: 0, monthly: 0 }))).toMatch(/不可同時為 0/)
  })

  it('共同期間取所有標的都有資料的月份,不回填尚未成立的 ETF', () => {
    const out = commonMonths([asset('A', [1, 1, 1, 1]), asset('B', [1, 1], { start: '2020-03' })], null, null)
    expect(out.ok && out.months).toEqual(['2020-03', '2020-04'])
  })

  it('中間整月缺價時拒絕回測,而不是拿前值補', () => {
    const b = asset('B', [1, 1, 1])
    b.prices.splice(1, 1)
    const out = commonMonths([asset('A', [1, 1, 1]), b], null, null)
    expect(out.ok).toBe(false)
    expect(!out.ok && out.error).toMatch(/2020-02/)
  })

  it('手續費預算:連最低手續費都不夠就不買', () => {
    const f = { feeRate: 0.001425, minFee: 20, sellTaxRate: 0 }
    expect(affordable(15, f)).toBe(0)
    expect(affordable(1_000, f)).toBe(980)
    expect(affordable(1_000_000, f)).toBeCloseTo(1_000_000 / 1.001425, 6)
  })

  it('CSV 匯出防公式注入,數值原樣', () => {
    expect(toCsv([['=HYPERLINK("x")', -5, null], ['a,b', 1.5, '@x']]))
      .toBe(`"'=HYPERLINK(""x"")",-5,\na,b",1.5,'@x`.replace('a,b"', '"a,b"'))
  })
})
