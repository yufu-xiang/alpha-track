import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureMeta, fixtureRankings } from '../data/fixture'
import { MarketExposurePanel } from './MarketExposurePanel'
import { Exposure } from './tools/Exposure'

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: !url.includes('global'),
    json: async () => (url.includes('meta') ? fixtureMeta : fixtureRankings),
  })))
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

const headline = () => screen.getByText(/股票市場曝險\(淨\)/).closest('.card')!.querySelector('dd')!

describe('資產配置曝險', () => {
  it('預設 0050 50% + 現金 50% → 股票市場曝險 50.0%', async () => {
    render(<Exposure />)
    await screen.findAllByRole('option', { name: /元大台灣50/, hidden: true })
    expect(headline()).toHaveTextContent('50.0%')
    const cashCard = [...document.querySelectorAll('.card')].find((c) => c.querySelector('dt')?.textContent === '現金')!
    expect(cashCard).toHaveTextContent('50.0%')
  })

  it('改成 0050 100% → 100%;找不到的代號明說', async () => {
    render(<Exposure />)
    await screen.findAllByRole('option', { name: /元大台灣50/, hidden: true })
    await userEvent.click(screen.getByRole('button', { name: '移除第 2 項' }))
    const w = screen.getByLabelText('第 1 項比重')
    await userEvent.clear(w)
    await userEvent.type(w, '100')
    expect(headline()).toHaveTextContent('100.0%')
    await userEvent.click(screen.getByRole('button', { name: '+ 加入一項' }))
    await userEvent.type(screen.getByLabelText('第 2 項標的'), 'ZZZZ')
    await userEvent.type(screen.getByLabelText('第 2 項比重'), '10')
    expect(screen.getByRole('alert')).toHaveTextContent('找不到 ZZZZ')
  })

  it('我的組合:持倉市值 + 帳上現金 + 帳外現金', async () => {
    const info = new Map([['0050', { code: '0050', name: '元大台灣50', category: '市值型', region: '台灣',
      isLeveraged: false, isInverse: false }]])
    render(<MarketExposurePanel info={info} ledgerCash={50_000} holdings={[{ code: '0050', marketValue: 100_000 }]} />)
    expect(headline()).toHaveTextContent('66.7%')
    await userEvent.type(screen.getByLabelText(/帳外現金/), '50000')
    expect(headline()).toHaveTextContent('50.0%')
    expect(within(screen.getByRole('table')).getAllByRole('cell', { name: '現金' }).length).toBeGreaterThan(0)
  })
})
