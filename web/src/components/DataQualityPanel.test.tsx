import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { fixtureQuality } from '../data/fixture'
import { DataQualityPanel } from './DataQualityPanel'

describe('DataQualityPanel', () => {
  it('列出來源、還原方式、口徑、幣別與涵蓋日期', () => {
    render(<DataQualityPanel quality={fixtureQuality()} listingDate="2003-06-30" />)
    expect(screen.getByText(/FinMind 原始日價/)).toBeInTheDocument()
    expect(screen.getByText(/自行還原/)).toBeInTheDocument()
    expect(screen.getByText(/含息總報酬/)).toBeInTheDocument()
    expect(screen.getByText('新台幣')).toBeInTheDocument()
    expect(screen.getByText('2003/06/30')).toBeInTheDocument()
    expect(screen.getByText('2014/01/02')).toBeInTheDocument()
    expect(screen.getByText('未發現需要留意的問題')).toBeInTheDocument()
  })

  it('排除狀態要說明後果與原因', () => {
    render(<DataQualityPanel listingDate={null} quality={fixtureQuality({
      status: 'excluded',
      flags: [{ type: 'suspected_split', level: 'critical', message: '2026-11-17 疑似分割', date: '2026-11-17' }],
    })} />)
    expect(screen.getByText(/不列入排行名次、不可用於回測/)).toBeInTheDocument()
    expect(screen.getByText('疑似未還原分割')).toBeInTheDocument()
    expect(screen.getByText(/2026-11-17 疑似分割/)).toBeInTheDocument()
  })

  it('舊版資料沒有品質欄位時明說,不假裝一切正常', () => {
    render(<DataQualityPanel quality={undefined} listingDate={null} />)
    expect(screen.getByText(/沒有附上品質資訊/)).toBeInTheDocument()
  })
})
