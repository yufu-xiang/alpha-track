import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_FEE_CONFIG } from '../lib/fees'
import { TransactionForm } from './TransactionForm'

const global = {
  data_date: '2026-12-31', base_currency: 'TWD', fx_source: '', fx_last: { USD: { date: '2026-12-31', rate: 33.09 } },
  etfs: [{ id: 'US:VT', code: 'VT', market: 'US', currency: 'USD', name: 'Vanguard Total World', category: null,
    region: null, close: 148.98, last_date: '2026-12-30', data_start: '2008-06-26', twd_start: null,
    returns_local: {} as never, returns_twd: {} as never, quality: null }],
}

describe('記錄外幣標的(GLOBAL-01)', () => {
  it('選擇 US:VT 後以原幣記價,預填最新匯率,不套台股手續費與證交稅', async () => {
    const onAdd = vi.fn()
    render(<TransactionForm fees={DEFAULT_FEE_CONFIG} rows={[]} onAdd={onAdd} global={global} />)
    await userEvent.type(screen.getByPlaceholderText('0050'), 'US:VT')
    expect(screen.getByLabelText(/價格\(USD\)/)).toBeInTheDocument()
    expect(screen.getByLabelText(/成交匯率/)).toHaveValue(33.09)
    await userEvent.type(screen.getByLabelText('股數'), '10')
    await userEvent.type(screen.getByLabelText(/價格\(USD\)/), '148.98')
    expect(screen.getByLabelText(/手續費\(USD\)/)).toHaveValue(0)
    await userEvent.click(screen.getByRole('button', { name: '新增' }))
    expect(onAdd.mock.calls[0]![0]).toMatchObject({ code: 'US:VT', price: 148.98, currency: 'USD', fxRate: 33.09, tax: 0 })
  })
})
