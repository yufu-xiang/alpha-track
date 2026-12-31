import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureDetail, fixtureMeta, fixtureRankings } from '../data/fixture'
import { Cost } from './tools/Cost'
import { GlobalEtfs } from './tools/GlobalEtfs'
import { Stress } from './tools/Stress'

const GLOBAL = {
  data_date: '2026-12-31', base_currency: 'TWD', fx_source: '臺灣銀行', fx_last: { USD: { date: '2026-12-31', rate: 33.09 } },
  etfs: [{ id: 'US:VT', code: 'VT', market: 'US', currency: 'USD', name: 'Vanguard Total World', category: null,
    region: '全球', close: 148.98, last_date: '2026-12-30', data_start: '2008-06-26', twd_start: '2008-06-26',
    returns_local: { M1: 0.01, M3: 0.02, YTD: 0.05, Y1: 0.0582, Y3: 0.3, Y5: 0.5, Y10: 1 },
    returns_twd: { M1: 0.02, M3: 0.03, YTD: 0.1, Y1: 0.1151, Y3: 0.35, Y5: 0.6, Y10: 1.2 }, quality: null }],
}

/** 2020-01-02 起每個交易日一點:先跌 20% 再漲回。 */
function covidSeries() {
  const values = [100, 95, 90, 85, 80, 85, 90, 95, 100, 102]
  return { start: '2020-01-02', days: values.map((_, i) => i * 20), adj: values, close: values }
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = url.includes('global.json') ? GLOBAL
      : url.includes('global/') ? { id: 'US:VT', name: 'VT', currency: 'USD', series: {
          start: '2025-12-30', days: [0, 1, 2, 366], close: [100, 98, 99, 110],
          adj: [100, 100, 101.02, 113.5], fx: [32, 32, 32, 33] } }
      : url.includes('meta') ? fixtureMeta
      : url.includes('benchmark') ? { start: null, days: [], value: [] }
      : url.includes('etf/') ? fixtureDetail({ code: /etf\/([^.]+)/.exec(url)![1]!, series: covidSeries(),
          expense_ratio: 0.0042, expense_year: 2025 })
      : fixtureRankings
    return { ok: true, json: async () => body }
  }))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('長期投資成本(COST-01)', () => {
  it('預設兩組費率:低費率方案期末較多,並區分直接費用與機會成本', () => {
    render(<Cost />)
    const gap = screen.getByText('終值差距(B − A)').nextSibling!
    expect(Number(gap.textContent!.replaceAll(',', ''))).toBeGreaterThan(0)
    expect(screen.getByText('含複利的機會成本')).toBeInTheDocument()
    expect(screen.getByText(/不是任何 ETF 的真實歷史/)).toBeInTheDocument()
  })

  it('可帶入 ETF 的年度總費用率並標示來源', async () => {
    render(<Cost />)
    const input = screen.getAllByLabelText(/帶入 ETF 的年度總費用率/)[0]!
    await userEvent.type(input, '0050')
    expect(await screen.findByText(/0050 2025 年度總費用率/)).toBeInTheDocument()
  })
})

describe('歷史壓力測試(STRESS-01)', () => {
  it('疫情區間:顯示最大回撤 −20% 與恢復日', async () => {
    render(<Stress />)
    await userEvent.clear(screen.getByLabelText('股六債四 配置'))
    await userEvent.type(screen.getByLabelText('股六債四 配置'), '0056:100')
    await userEvent.click(screen.getByRole('button', { name: '開始壓力測試' }))
    const region = await screen.findByRole('region', { name: '壓力測試結果' })
    const row = within(region).getByRole('row', { name: /全股票/ })
    expect(within(row).getByText('-20.00%')).toBeInTheDocument()
    expect(within(row).getByText(/2020\/06\/10/)).toBeInTheDocument()
  })

  it('2000 網路泡沫:資料不足時明說無資料', async () => {
    render(<Stress />)
    await userEvent.click(screen.getByRole('button', { name: '2000 網路泡沫' }))
    await userEvent.click(screen.getByRole('button', { name: '開始壓力測試' }))
    expect((await screen.findAllByText(/無資料/)).length).toBeGreaterThan(0)
  })
})

describe('全球 ETF(GLOBAL-01)', () => {
  it('切換新台幣與原幣計價,並揭露匯率與預扣稅限制', async () => {
    render(<GlobalEtfs />)
    expect(await screen.findByText('US:VT')).toBeInTheDocument()
    expect(screen.getByText('+11.51%')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '原幣計價' }))
    expect(screen.getByText('+5.82%')).toBeInTheDocument()
    expect(screen.getByText(/美元兌新台幣 33\.090/)).toBeInTheDocument()
    expect(screen.getAllByText(/股息預扣稅/).length).toBeGreaterThan(0)
  })

  it('輸入自訂預扣稅率後顯示稅後估算,低於稅前', async () => {
    render(<GlobalEtfs />)
    await screen.findByText('US:VT')
    const input = screen.getByLabelText(/股息預扣稅率/)
    await userEvent.clear(input)
    await userEvent.type(input, '30')
    const table = await screen.findByRole('table', { name: /一年為累積報酬/ })
    const row = within(table).getByRole('row', { name: /US:VT/ })
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent)
    expect(cells[1]).not.toBe('—')
    expect(parseFloat(cells[2]!)).toBeLessThan(parseFloat(cells[1]!))
  })
})
