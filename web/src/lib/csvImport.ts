/**
 * CSV 交易匯入(計劃書 PLAN-01)。預覽 → 驗證 → 重複警示 → 使用者確認。
 *
 * 欄位以表頭對應,支援中英文常見寫法(券商匯出檔的欄名各不相同,但多半在這張表裡)。
 * 每一列獨立驗證,錯誤列列出原因、不匯入;與帳本中既有交易(同日期、類型、代號、
 * 股數、價格)或檔案內其他列相同的,標為疑似重複,預設不匯入 —— 不靜默重複計入。
 */
import { CASH_CODE, type Transaction, type TxType } from './portfolio'

const HEADERS: Record<keyof Omit<Transaction, 'id' | 'estimated'>, string[]> = {
  date: ['date', '日期', '交易日期', '成交日期', '交易日'],
  type: ['type', '類型', '類別', '買賣', '交易類別', '買賣別'],
  code: ['code', '代號', '股票代號', '證券代號', '商品代號'],
  shares: ['shares', '股數', '成交股數', '數量'],
  price: ['price', '價格', '成交價', '成交單價', '單價', '金額'],
  fee: ['fee', '手續費'],
  tax: ['tax', '交易稅', '證交稅'],
  currency: ['currency', '幣別'],
  fxRate: ['fxrate', 'fx_rate', '匯率', '成交匯率'],
}

const TYPES: Record<TxType, string[]> = {
  buy: ['buy', '買進', '買', '現買', '整股買進'],
  sell: ['sell', '賣出', '賣', '現賣', '整股賣出'],
  dividend: ['dividend', '配息', '股息', '現金股利'],
  split: ['split', '分割'],
  deposit: ['deposit', '存入', '入金'],
  withdraw: ['withdraw', '提領', '出金'],
}

export const CSV_TEMPLATE = [
  'date,type,code,shares,price,fee,tax',
  '2026-01-05,buy,0050,100,195.5,28,0',
  '2026-01-05,deposit,,,30000,0,0',
].join('\n')

export interface ImportRow {
  line: number
  tx: Transaction | null
  errors: string[]
  duplicate: boolean
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1 }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1
      row.push(cell); cell = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

function parseDate(raw: string): string | null {
  const s = raw.trim()
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s)
  let y: number
  if (m) y = Number(m[1])
  else {
    m = /^(\d{2,3})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s)   // 民國年
    if (!m) return null
    y = Number(m[1]) + 1911
  }
  const iso = `${y}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso
}

function parseNumber(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null
  const n = Number(raw.replaceAll(',', '').trim())
  return Number.isFinite(n) ? n : null
}

const key = (t: Pick<Transaction, 'date' | 'type' | 'code' | 'shares' | 'price'>) =>
  `${t.date}|${t.type}|${t.code}|${t.shares}|${t.price}`

export type CsvField = keyof typeof HEADERS
export const CSV_FIELDS = Object.keys(HEADERS) as CsvField[]
export const REQUIRED_FIELDS: CsvField[] = ['date', 'type', 'price']

/**
 * 使用者自訂的對應:哪個欄位在第幾欄、哪些買賣別文字代表哪種交易。
 * 券商匯出檔的欄名與買賣別寫法各家不同,自動辨識不到時由使用者指定,
 * 並依表頭記住,同一家券商的檔案下次自動套用。
 */
export interface CsvMapping {
  columns: Partial<Record<CsvField, number>>
  /** 買賣別文字(小寫、去空白)→ 交易類型;null 代表這種列略過不匯入 */
  typeAliases: Record<string, TxType | null>
}

export interface CsvInspection {
  headers: string[]
  /** 自動辨識 + 使用者對應後的欄位位置;-1 代表沒有 */
  columns: Record<CsvField, number>
  missing: CsvField[]
  /** 類型欄裡認不得、也還沒被對應的值 */
  unknownTypes: string[]
}

function resolveColumns(header: string[], mapping?: CsvMapping): Record<CsvField, number> {
  return Object.fromEntries(CSV_FIELDS.map((field) => {
    const manual = mapping?.columns[field]
    if (manual !== undefined && manual >= 0 && manual < header.length) return [field, manual]
    if (manual === -1) return [field, -1]
    return [field, header.findIndex((h) => HEADERS[field].includes(h))]
  })) as Record<CsvField, number>
}

function resolveType(raw: string, mapping?: CsvMapping): TxType | null | undefined {
  const value = raw.trim().toLowerCase()
  if (mapping && value in mapping.typeAliases) return mapping.typeAliases[value]
  return (Object.keys(TYPES) as TxType[]).find((t) => TYPES[t].includes(value))
}

export function inspectCsv(text: string, mapping?: CsvMapping): CsvInspection | null {
  const table = parseCsv(text)
  if (table.length < 1) return null
  const headers = table[0]!.map((h) => h.trim())
  const columns = resolveColumns(headers.map((h) => h.toLowerCase()), mapping)
  const missing = REQUIRED_FIELDS.filter((f) => columns[f] < 0)
  const unknown = new Set<string>()
  if (columns.type >= 0) {
    for (const row of table.slice(1)) {
      const raw = (row[columns.type] ?? '').trim()
      if (raw && resolveType(raw, mapping) === undefined) unknown.add(raw.toLowerCase())
    }
  }
  return { headers, columns, missing, unknownTypes: [...unknown] }
}

/** 表頭簽章:同一家券商的匯出檔表頭相同,用來記住對應。 */
export function headerSignature(text: string): string {
  return (parseCsv(text)[0] ?? []).map((h) => h.trim().toLowerCase()).join('|')
}

const MAPPING_KEY = 'alpha-track:csv-mappings'

export function loadCsvMapping(signature: string): CsvMapping | null {
  try {
    const all = JSON.parse(localStorage.getItem(MAPPING_KEY) ?? '{}') as Record<string, CsvMapping>
    const m = all[signature]
    return m && typeof m.columns === 'object' && typeof m.typeAliases === 'object' ? m : null
  } catch {
    return null
  }
}

export function saveCsvMapping(signature: string, mapping: CsvMapping): void {
  try {
    const all = JSON.parse(localStorage.getItem(MAPPING_KEY) ?? '{}') as Record<string, CsvMapping>
    all[signature] = mapping
    localStorage.setItem(MAPPING_KEY, JSON.stringify(all))
  } catch { /* 無痕模式:這次照樣匯入,只是下次要重選 */ }
}

export function importCsv(text: string, existing: Transaction[], mapping?: CsvMapping):
  { ok: true; rows: ImportRow[] } | { ok: false; error: string } {
  const table = parseCsv(text)
  if (table.length < 2) return { ok: false, error: '檔案沒有資料列。' }
  const header = table[0]!.map((h) => h.trim().toLowerCase())
  const col = resolveColumns(header, mapping)
  const missing = REQUIRED_FIELDS.filter((f) => col[f] < 0)
  if (missing.length > 0) {
    return { ok: false, error: `找不到必要欄位:${missing.join('、')}。請在下方指定欄位對應,或下載範本對照欄名。` }
  }
  const seen = new Set(existing.map(key))
  const rows: ImportRow[] = table.slice(1).map((cells, i) => {
    const line = i + 2
    const errors: string[] = []
    const get = (f: keyof typeof HEADERS) => (col[f] >= 0 ? cells[col[f]] ?? '' : '')
    const date = parseDate(get('date'))
    if (!date) errors.push('日期無法辨識')
    const resolved = resolveType(get('type'), mapping)
    if (resolved === null) return { line, tx: null, errors: ['依你的對應設定略過'], duplicate: false }
    const type = resolved
    if (!type) errors.push(`無法辨識的類型「${get('type')}」`)
    const cash = type === 'deposit' || type === 'withdraw'
    const code = cash ? CASH_CODE : get('code').trim().toUpperCase()
    if (!cash && !/^([A-Z]+:)?[A-Z0-9]+$/.test(code)) errors.push('代號無效')
    const shares = parseNumber(get('shares')) ?? 0
    const price = parseNumber(get('price'))
    if (price === null || price <= 0) errors.push('價格/金額必須為正數')
    if (type && !cash && type !== 'split' && !(shares > 0)) errors.push('股數必須為正數')
    // 外幣標的(市場:代號)必須有成交匯率,否則無法換算成新台幣。
    const foreign = code.includes(':')
    const fxRate = parseNumber(get('fxRate'))
    if (foreign && type !== 'split' && !(fxRate !== null && fxRate > 0)) errors.push('外幣標的需要成交匯率')
    const fee = parseNumber(get('fee')) ?? 0
    const tax = parseNumber(get('tax')) ?? 0
    if (fee < 0 || tax < 0) errors.push('手續費與交易稅不可為負數')
    if (errors.length > 0) return { line, tx: null, errors, duplicate: false }
    const tx: Transaction = {
      id: `csv-${Date.now()}-${line}-${Math.random().toString(36).slice(2, 7)}`,
      type: type!, code, date: date!, shares: cash || type === 'split' ? 0 : shares,
      price: price!, fee, tax,
      ...(foreign && type !== 'split' ? { currency: get('currency').trim().toUpperCase() || 'USD', fxRate: fxRate! } : {}),
    }
    const k = key(tx)
    const duplicate = seen.has(k)
    seen.add(k)
    return { line, tx, errors, duplicate }
  })
  return { ok: true, rows }
}
