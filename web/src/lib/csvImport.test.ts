import { describe, expect, it } from 'vitest'
import { CSV_TEMPLATE, importCsv, parseCsv } from './csvImport'

describe('CSV 交易匯入(PLAN-01)', () => {
  it('範本可直接匯入', () => {
    const r = importCsv(CSV_TEMPLATE, [])
    expect(r.ok && r.rows.map((x) => x.tx?.type)).toEqual(['buy', 'deposit'])
  })

  it('中文欄名、民國年、千分位、BOM 都能辨識', () => {
    const r = importCsv('﻿成交日期,買賣別,股票代號,成交股數,成交價,手續費,證交稅\n115/1/5,現買,0050,"1,000",195.5,278,0', [])
    expect(r.ok && r.rows[0]!.tx).toMatchObject({ date: '2026-01-05', type: 'buy', code: '0050', shares: 1000 })
  })

  it('錯誤列說明原因、不匯入', () => {
    const r = importCsv('date,type,code,shares,price\n2026-13-01,buy,0050,10,100\n2026-01-02,hold,0050,10,100', [])
    expect(r.ok && r.rows[0]!.errors).toContain('日期無法辨識')
    expect(r.ok && r.rows[1]!.errors[0]).toMatch(/無法辨識的類型/)
  })

  it('與帳本或檔案內重複的列標為疑似重複,不靜默重複計入', () => {
    const existing = [{ id: 'x', type: 'buy' as const, code: '0050', date: '2026-01-05',
      shares: 100, price: 195.5, fee: 28, tax: 0 }]
    const r = importCsv(`${CSV_TEMPLATE}\n2026-01-05,deposit,,,30000,0,0`, existing)
    expect(r.ok && r.rows.map((x) => x.duplicate)).toEqual([true, false, true])
  })

  it('缺必要欄位直接拒絕', () => {
    expect(importCsv('foo,bar\n1,2', []).ok).toBe(false)
    expect(parseCsv('a,"b,""c"""\n')).toEqual([['a', 'b,"c"']])
  })
})
