import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fixtureMeta, fixtureRankings } from './data/fixture'
import { applyFilters, isBroadIndexFund } from './lib/filtering'
import type { EtfRow } from './types'

const base = fixtureRankings.etfs[0]!
const row = (code: string, over: Partial<EtfRow>): EtfRow => ({ ...base, code, name: code, ...over })
const ROWS: EtfRow[] = [
  row('0050', { category: '市值型', benchmark_id: '1:台灣50', expense_ratio: 0.0042, fund_size: 1e12 }),
  row('006208', { category: '市值型', benchmark_id: '1:台灣50', expense_ratio: 0.0024, fund_size: 3e11 }),
  row('00679B', { category: '債券型', benchmark_id: '1:美債20', expense_ratio: 0.0015, fund_size: 2e11 }),
  row('0056', { category: '高股息', benchmark_id: '1:高股息' }),
  row('00981A', { category: '主動型', benchmark_id: null }),
  row('00631L', { category: '槓桿型', benchmark_id: 'L:台灣50', is_leveraged: true }),
  row('OLD', { category: '市值型', benchmark_id: undefined }),
]

describe('指數投資檢視(計劃書 §8)', () => {
  it('只留被動、非槓桿/反向、廣泛市場的指數 ETF;缺 metadata 的不納入', () => {
    expect(ROWS.filter(isBroadIndexFund).map((r) => r.code)).toEqual(['0050', '006208', '00679B'])
    const out = applyFilters(ROWS, { categories: [], regions: [], query: '', showLevered: true, indexInvesting: true })
    expect(out.map((r) => r.code)).toEqual(['0050', '006208', '00679B'])
  })

  describe('排行榜頁', () => {
    beforeEach(() => {
      localStorage.clear()
      vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
        ok: true,
        json: async () => (url.includes('meta') ? { ...fixtureMeta, etf_count: ROWS.length }
          : { ...fixtureRankings, etfs: ROWS }),
      })))
    })
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

    it('切換後篩選並改用長期與費用欄位;切回全部市場還原原本欄位', async () => {
      render(<App />)
      await userEvent.click(await screen.findByRole('button', { name: '指數投資' }))
      expect(screen.getByText(/這是篩選,不是推薦/)).toBeInTheDocument()
      const table = screen.getByRole('table')
      expect(within(table).getByRole('columnheader', { name: /年度總費用率/ })).toBeInTheDocument()
      expect(within(table).getByRole('columnheader', { name: /十年/ })).toBeInTheDocument()
      expect(within(table).queryByRole('link', { name: '0056' })).toBeNull()
      expect(within(table).getByText('0.24%')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: '全部市場' }))
      expect(within(screen.getByRole('table')).queryByRole('columnheader', { name: /年度總費用率/ })).toBeNull()
      expect(within(screen.getByRole('table')).getByRole('link', { name: '0056' })).toBeInTheDocument()
    })
  })
})
