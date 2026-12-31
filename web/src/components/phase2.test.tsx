import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureDetail, fixtureRankings } from '../data/fixture'
import { DEFAULT_FEE_CONFIG } from '../lib/fees'
import type { Transaction } from '../lib/portfolio'
import { CsvImportPanel } from './CsvImportPanel'
import { DisciplinePanel } from './DisciplinePanel'
import { ExposurePanel } from './ExposurePanel'
import { PerformancePanel } from './PerformancePanel'
import { PlanPanel } from './PlanPanel'

const series = { start: '2025-01-02', days: [0, 365], adj: [10, 11], close: [10, 11] }

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const code = /etf\/([^.]+)\.json/.exec(url)?.[1] ?? '0050'
    return { ok: true, json: async () => fixtureDetail({
      code, series,
      holdings: code === '00679B' ? { year_month: null, items: [] }
        : { year_month: '202611', items: [{ code: '2330', name: '台積電', weight: 0.5 }] },
    }) }
  }))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

const tx = (t: Partial<Transaction> & Pick<Transaction, 'type' | 'date'>): Transaction =>
  ({ id: `${t.type}${t.date}`, code: 'CASH', shares: 0, price: 0, fee: 0, tax: 0, ...t })

describe('投資績效面板(PERF-01)', () => {
  it('現金帳模式顯示 TWR、XIRR,並標示模式', async () => {
    render(<PerformancePanel rows={fixtureRankings.etfs} asOf="2026-01-02" transactions={[
      tx({ type: 'deposit', date: '2025-01-02', price: 100 }),
      tx({ type: 'buy', date: '2025-01-02', code: 'TEST', shares: 10, price: 10 }),
    ]} />)
    expect(await screen.findByText(/現金帳模式/)).toBeInTheDocument()
    const card = screen.getByText('累積報酬(TWR)').closest('.card')!
    expect(within(card as HTMLElement).getByText('+10.00%')).toBeInTheDocument()
  })

  it('沒有存提款紀錄時標示為估算模式', async () => {
    render(<PerformancePanel rows={fixtureRankings.etfs} asOf="2026-01-02" transactions={[
      tx({ type: 'buy', date: '2025-01-02', code: 'TEST', shares: 10, price: 10 }),
    ]} />)
    expect(await screen.findByText(/估算模式/)).toBeInTheDocument()
  })
})

describe('定期投資計畫(PLAN-01)', () => {
  it('試算的買進要確認後才寫入交易紀錄', async () => {
    localStorage.setItem('alpha-track:plans', JSON.stringify({ version: 1, plans: [{
      id: 'p', name: '退休', monthlyAmount: 20_000, startMonth: '2026-12', dayOfMonth: 5,
      targetAmount: null, targetDate: null, allocations: { '0050': 1 } }] }))
    const onAdd = vi.fn()
    render(<PlanPanel transactions={[tx({ type: 'deposit', date: '2026-12-05', price: 15_000 })]}
                      rows={fixtureRankings.etfs} fees={DEFAULT_FEE_CONFIG} marketValues={new Map()}
                      today="2026-12-31" onAddTransactions={onAdd} />)
    expect(screen.getByText('本月完成率').nextSibling).toHaveTextContent('75%')
    await userEvent.click(screen.getByRole('button', { name: /試算 5,000 元的買進/ }))
    expect(onAdd).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '確認寫入交易紀錄' }))
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd.mock.calls[0]![0][0]).toMatchObject({ type: 'buy', code: '0050' })
  })
})

describe('CSV 匯入(PLAN-01)', () => {
  it('預覽後確認,重複列預設不匯入', async () => {
    const onImport = vi.fn()
    const existing = [tx({ type: 'buy', date: '2026-01-05', code: '0050', shares: 100, price: 195.5 })]
    render(<CsvImportPanel transactions={existing} onImport={onImport} />)
    const csv = 'date,type,code,shares,price\n2026-01-05,buy,0050,100,195.5\n2026-02-05,buy,0050,10,200'
    const file = new File([csv], 't.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: async () => csv })
    await userEvent.upload(screen.getByLabelText('選擇 CSV'), file)
    expect(await screen.findByText(/疑似重複 1 筆/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }))
    expect(onImport.mock.calls[0]![0]).toHaveLength(1)
  })
})

describe('紀律提醒(DISC-01)', () => {
  it('目標 60%、實際 67%、門檻 5 個百分點:顯示偏離 7 個百分點;標記已讀後消失', async () => {
    localStorage.setItem('alpha-track:discipline', JSON.stringify({ version: 1,
      settings: { driftAbs: 0.05, lastReviewed: '2026-12-01' }, state: { done: {}, snoozed: {} } }))
    render(<DisciplinePanel rows={fixtureRankings.etfs} targets={{ '0050': 0.6, '0056': 0.4 }}
                            cash={0} fees={DEFAULT_FEE_CONFIG} today="2026-12-31" plan={null}
                            holdings={[{ code: '0050', shares: 67, price: 100, weight: 0.67 },
                              { code: '0056', shares: 33, price: 100, weight: 0.33 }]} />)
    expect(screen.getByText(/0050 配置偏離 \+7\.0 個百分點/)).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: '已讀' })[0]!)
    expect(screen.queryByText(/0050 配置偏離/)).toBeNull()
    expect(screen.getByText(/這是試算,不會下單/)).toBeInTheDocument()
  })
})

describe('穿透式分析(EXP-01)', () => {
  it('列出覆蓋率與未知部分,無成分股的 ETF 明列', async () => {
    render(<ExposurePanel current={{ '0050': 0.5, '00679B': 0.5 }} targets={{}} rows={fixtureRankings.etfs} />)
    expect(await screen.findByText('2330 台積電')).toBeInTheDocument()
    expect(screen.getByText('成分股可辨識的比重').nextSibling).toHaveTextContent('25.00%')
    expect(screen.getByText(/沒有成分股資料:00679B/)).toBeInTheDocument()
  })
})

describe('CSV 欄位對應(券商匯出檔)', () => {
  it('辨識不到時顯示對應表;指定後可匯入,並記住對應', async () => {
    const onImport = vi.fn()
    render(<CsvImportPanel transactions={[]} onImport={onImport} />)
    const csv = '成交日,交易別,商品,數量,單價\n2026/01/05,現股買進,0050,100,195.5'
    const file = new File([csv], 'broker.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: async () => csv })
    await userEvent.upload(screen.getByLabelText('選擇 CSV'), file)
    const mapping = await screen.findByLabelText('欄位對應')
    await userEvent.selectOptions(within(mapping).getByLabelText('日期(必要)'), '成交日')
    await userEvent.selectOptions(within(mapping).getByLabelText('類型/買賣別(必要)'), '交易別')
    await userEvent.selectOptions(within(mapping).getByLabelText('代號'), '商品')
    await userEvent.selectOptions(within(mapping).getByLabelText('股數'), '數量')
    await userEvent.selectOptions(screen.getByLabelText('「現股買進」'), '買進')
    await userEvent.click(screen.getByRole('button', { name: '確認匯入 1 筆' }))
    expect(onImport.mock.calls[0]![0][0]).toMatchObject({ type: 'buy', code: '0050', shares: 100, date: '2026-01-05' })
    expect(localStorage.getItem('alpha-track:csv-mappings')).toContain('現股買進')
  })
})
