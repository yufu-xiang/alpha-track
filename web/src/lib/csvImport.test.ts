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

describe('CSV 匯入外幣標的', () => {
  it('需要成交匯率,帶入幣別', () => {
    const r = importCsv('date,type,code,shares,price,fxrate,currency\n2026-01-05,buy,US:VT,10,140,32.5,USD\n2026-01-06,buy,US:VT,10,140,,', [])
    expect(r.ok && r.rows[0]!.tx).toMatchObject({ code: 'US:VT', currency: 'USD', fxRate: 32.5 })
    expect(r.ok && r.rows[1]!.errors).toContain('外幣標的需要成交匯率')
  })
})

describe('自訂欄位與買賣別對應(券商匯出檔)', () => {
  const broker = '成交日,交易別,商品,數量,單價\n2026/01/05,現股買進,0050,100,195.5\n2026/01/06,現股賣出,0050,50,197\n2026/01/07,借券,0050,10,1'

  it('檢視表頭:找出缺的必要欄位與認不得的買賣別', async () => {
    const { inspectCsv } = await import('./csvImport')
    const i = inspectCsv(broker)!
    expect(i.missing).toEqual(['date', 'type'])   // 單價可自動辨識
  })

  it('指定對應後可以匯入;對應為略過的列不匯入', async () => {
    const { importCsv, inspectCsv } = await import('./csvImport')
    const mapping = { columns: { date: 0, type: 1, code: 2, shares: 3, price: 4 },
      typeAliases: { '現股買進': 'buy' as const, '現股賣出': 'sell' as const } }
    expect(inspectCsv(broker, mapping)!.unknownTypes).toEqual(['借券'])
    const r = importCsv(broker, [], { ...mapping, typeAliases: { ...mapping.typeAliases, '借券': null } })
    expect(r.ok && r.rows.map((x) => x.tx?.type ?? x.errors[0])).toEqual(['buy', 'sell', '依你的對應設定略過'])
  })

  it('依表頭記住對應', async () => {
    const { headerSignature, loadCsvMapping, saveCsvMapping } = await import('./csvImport')
    localStorage.clear()
    const sig = headerSignature(broker)
    saveCsvMapping(sig, { columns: { date: 0 }, typeAliases: {} })
    expect(loadCsvMapping(sig)!.columns.date).toBe(0)
    expect(loadCsvMapping('other')).toBeNull()
  })
})
