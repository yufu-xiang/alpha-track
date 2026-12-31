import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureDetail, fixtureMeta, fixtureQuality, fixtureRankings } from '../data/fixture'
import type { RankingsData } from '../types'
import { RollingReturns } from './RollingReturns'
import { SameIndexPanel } from './SameIndex'
import { Backtest } from './tools/Backtest'

/** 自 2020-01 起每月一點的序列。 */
function monthlySeries(n: number, g: number) {
  const start = Date.UTC(2020, 0, 28)
  const days: number[] = []
  const adj: number[] = []
  for (let i = 0; i < n; i += 1) {
    days.push(Math.round((Date.UTC(2020, i, 28) - start) / 86_400_000))
    adj.push(100 * (1 + g) ** i)
  }
  return { start: '2020-01-28', days, adj, close: adj }
}

const INDEXES = {
  data_date: '2026-12-30', tracking_metrics_available: false,
  groups: [{ id: '1:台灣50', name: '臺灣50指數', leveraged: false, inverse: false, members: [
    { code: '0050', name: '元大台灣50', issuer: '元大', listing_date: '2003-06-30', data_start: '2003-06-30',
      expense_ratio: 0.0042, expense_year: 2025, fund_size: 1e12, avg_turnover: 3e9,
      premium_discount: 0.001, premium_sample: 60, dividend_yield: 0.02,
      returns: { Y1: 0.4, Y3: 1.9, Y5: 1.9, Y10: 5.9 }, quality_status: 'ok' },
    { code: '006208', name: '富邦台50', issuer: '富邦', listing_date: '2012-07-17', data_start: '2012-07-17',
      expense_ratio: 0.0024, expense_year: 2025, fund_size: 3e11, avg_turnover: 1e9,
      premium_discount: 0.002, premium_sample: 60, dividend_yield: 0.02,
      returns: { Y1: 0.41, Y3: 1.95, Y5: 1.93, Y10: 6.0 }, quality_status: 'ok' },
  ] }],
}

function mockFetch(rankings: RankingsData = fixtureRankings) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = url.includes('meta') ? fixtureMeta
      : url.includes('indexes') ? INDEXES
      : url.includes('etf/') ? fixtureDetail({
          code: /etf\/([^.]+)\.json/.exec(url)![1]!,
          series: monthlySeries(25, url.includes('00679B') ? 0.002 : 0.01), dividends: [],
        })
      : rankings
    return { ok: true, json: async () => body }
  }))
}

beforeEach(() => { localStorage.clear(); mockFetch() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('投資組合回測頁(BT-01)', () => {
  it('預設兩組策略可直接回測,結果並排、同一段期間', async () => {
    render(<Backtest />)
    await userEvent.click(screen.getByRole('button', { name: '開始回測' }))
    const results = await screen.findByRole('region', { name: '回測結果' })
    const table = within(results).getAllByRole('table')[0]!
    expect(within(table).getByRole('columnheader', { name: '策略 A' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: '基準' })).toBeInTheDocument()
    expect(within(table).getByText('期末總資產')).toBeInTheDocument()
    expect(within(results).getByText(/共 25 個月/)).toBeInTheDocument()
  })

  it('配置合計不是 100% 時拒絕計算,不自動調整', async () => {
    render(<Backtest />)
    const weight = screen.getByLabelText('策略 A 第 1 檔配置')
    await userEvent.clear(weight)
    await userEvent.type(weight, '50')
    await userEvent.click(screen.getByRole('button', { name: '開始回測' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('合計必須為 100%')
  })

  it('品質狀態「待確認」的 ETF 不可用於回測', async () => {
    mockFetch({
      ...fixtureRankings,
      etfs: fixtureRankings.etfs.map((r) => (r.code === '0050'
        ? { ...r, quality: fixtureQuality({ status: 'excluded' }) } : r)),
    })
    render(<Backtest />)
    await screen.findAllByRole('option', { name: /元大台灣50/, hidden: true })
    await userEvent.click(screen.getByRole('button', { name: '開始回測' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('不可用於回測')
  })

  it('設定可儲存並載入', async () => {
    render(<Backtest />)
    await userEvent.type(screen.getByLabelText('設定名稱'), '六四股債')
    await userEvent.click(screen.getByRole('button', { name: '儲存設定' }))
    expect(screen.getByRole('option', { name: /六四股債/ })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('alpha-track:backtests')!).items).toHaveLength(1)
  })
})

describe('滾動報酬(ROLL-01)', () => {
  it('資料足夠時顯示樣本數;不足時說明零樣本而不是 0%', async () => {
    render(<RollingReturns series={monthlySeries(30, 0.01)} benchmark={null}
                           dataStart="2020-01-28" listingDate="2020-01-28" />)
    expect(screen.getByText(/不足一個完整的 5 年窗口/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '1 年' }))
    const table = screen.getByRole('table')
    expect(within(table).getByText('窗口數').nextSibling).toHaveTextContent('18')
    expect(screen.getByText(/不是未來會賺錢的機率/)).toBeInTheDocument()
  })
})

describe('同指數比較(IDX-01)', () => {
  it('列出追蹤同一指數的 ETF,並明示追蹤差異/誤差不提供的原因', async () => {
    render(<SameIndexPanel code="0050" trackingIndex="臺灣50指數" />)
    expect(await screen.findByRole('link', { name: '006208' })).toBeInTheDocument()
    expect(screen.getAllByText('不提供')).toHaveLength(2)
    expect(screen.getByText(/不以台股大盤或其他指數替代/)).toBeInTheDocument()
  })

  it('主動式 ETF 不做同指數比較', async () => {
    render(<SameIndexPanel code="00981A" trackingIndex="臺灣證券交易所發行量加權股價報酬指數" />)
    expect(await screen.findByText(/主動式 ETF 沒有追蹤目標指數/)).toBeInTheDocument()
  })
})
