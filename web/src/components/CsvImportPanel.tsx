/** 我的組合 → CSV 匯入交易(計劃書 PLAN-01)。預覽、驗證、重複警示、欄位對應,確認後才寫入。 */
import { useState } from 'react'
import {
  CSV_FIELDS, CSV_TEMPLATE, headerSignature, importCsv, inspectCsv, loadCsvMapping, REQUIRED_FIELDS,
  saveCsvMapping, type CsvField, type CsvInspection, type CsvMapping, type ImportRow,
} from '../lib/csvImport'
import { formatDate, formatNumber } from '../lib/format'
import type { Transaction, TxType } from '../lib/portfolio'

const FIELD_LABELS: Record<CsvField, string> = {
  date: '日期', type: '類型/買賣別', code: '代號', shares: '股數', price: '價格/金額',
  fee: '手續費', tax: '交易稅', currency: '幣別', fxRate: '成交匯率',
}
const TYPE_LABELS: Record<TxType, string> = {
  buy: '買進', sell: '賣出', dividend: '配息', split: '分割', deposit: '存入現金', withdraw: '提領現金',
}
const EMPTY: CsvMapping = { columns: {}, typeAliases: {} }

export function CsvImportPanel({ transactions, onImport }: {
  transactions: Transaction[]
  onImport: (txs: Transaction[]) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const [mapping, setMapping] = useState<CsvMapping>(EMPTY)
  const [showMapping, setShowMapping] = useState(false)
  const [rememberedFrom, setRememberedFrom] = useState(false)
  const [includeDuplicates, setIncludeDuplicates] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [readError, setReadError] = useState<string | null>(null)

  function read(file: File) {
    setStatus(null)
    void file.text().then((content) => {
      setReadError(null)
      setText(content)
      const remembered = loadCsvMapping(headerSignature(content))
      setMapping(remembered ?? EMPTY)
      setRememberedFrom(remembered !== null)
      const inspection = inspectCsv(content, remembered ?? undefined)
      setShowMapping(!!inspection && (inspection.missing.length > 0 || inspection.unknownTypes.length > 0))
    }).catch(() => setReadError('無法讀取檔案。'))
  }

  function downloadTemplate() {
    const blob = new Blob([`﻿${CSV_TEMPLATE}`], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'alpha-track-transactions-template.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const inspection: CsvInspection | null = text ? inspectCsv(text, mapping) : null
  const result = text && inspection && inspection.missing.length === 0 ? importCsv(text, transactions, mapping) : null
  const rows: ImportRow[] | null = result?.ok ? result.rows : null
  const error = readError ?? (result && !result.ok ? result.error : null)
  const valid = rows?.filter((r) => r.tx && (includeDuplicates || !r.duplicate)) ?? []
  const errors = rows?.filter((r) => r.errors.length > 0) ?? []
  const dups = rows?.filter((r) => r.duplicate) ?? []

  function setColumn(field: CsvField, index: number) {
    setMapping((m) => ({ ...m, columns: { ...m.columns, [field]: index } }))
  }
  function setAlias(value: string, type: TxType | null | '') {
    setMapping((m) => {
      const typeAliases = { ...m.typeAliases }
      if (type === '') delete typeAliases[value]
      else typeAliases[value] = type
      return { ...m, typeAliases }
    })
  }

  return (
    <section className="content-panel" aria-labelledby="csv-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">CSV IMPORT</p><h2 id="csv-heading">從 CSV 匯入交易</h2></div>
      </div>
      <p className="tool-note">
        自動辨識常見的中英文欄名與民國年日期;券商匯出檔辨識不到的欄位或買賣別,可以手動指定對應,
        並會依表頭記住,下次匯入同格式的檔案自動套用。先預覽,確認後才寫入;與既有交易相同的列預設不匯入。
      </p>
      <div className="portfolio__actions">
        <label className="portfolio__import">選擇 CSV
          <input type="file" accept=".csv,text/csv" onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) read(f)
            e.currentTarget.value = ''
          }} />
        </label>
        <button type="button" className="is-ghost" onClick={downloadTemplate}>下載範本</button>
        {inspection && (
          <button type="button" className="is-ghost" onClick={() => setShowMapping((v) => !v)}>
            {showMapping ? '收合欄位對應' : '調整欄位對應'}</button>
        )}
      </div>
      {rememberedFrom && <p className="tool-note" role="status">已套用上次為這種表頭儲存的欄位對應。</p>}
      {status && <p role="status" className="portfolio__notice">{status}</p>}

      {inspection && showMapping && (
        <div className="portfolio-import-preview" aria-label="欄位對應">
          <div className="tool-form">
            {CSV_FIELDS.map((field) => (
              <label key={field}>{FIELD_LABELS[field]}{REQUIRED_FIELDS.includes(field) ? '(必要)' : ''}
                <select value={inspection.columns[field]} onChange={(e) => setColumn(field, Number(e.target.value))}>
                  <option value={-1}>(沒有這一欄)</option>
                  {inspection.headers.map((h, i) => <option key={i} value={i}>{h || `第 ${i + 1} 欄`}</option>)}
                </select>
              </label>
            ))}
          </div>
          {inspection.unknownTypes.length > 0 && (
            <>
              <p className="tool-note">以下買賣別文字認不得,請指定代表哪種交易(或略過):</p>
              <div className="tool-form">
                {inspection.unknownTypes.map((value) => (
                  <label key={value}>「{value}」
                    <select value={mapping.typeAliases[value] === null ? 'skip' : mapping.typeAliases[value] ?? ''}
                            onChange={(e) => setAlias(value, e.target.value === 'skip' ? null
                              : e.target.value as TxType | '')}>
                      <option value="">請選擇</option>
                      {(Object.keys(TYPE_LABELS) as TxType[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
                      <option value="skip">略過這種列</option>
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {error && <p role="alert" className="error">{error}</p>}
      {rows && (
        <div className="portfolio-import-preview" aria-label="CSV 匯入預覽">
          <p>共 {rows.length} 列:可匯入 {rows.filter((r) => r.tx && !r.duplicate).length} 筆、
            疑似重複 {dups.length} 筆、錯誤或略過 {errors.length} 筆。</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>列</th><th>日期</th><th>類型</th><th>代號</th><th>股數</th><th>價格/金額</th><th>狀態</th></tr></thead>
              <tbody>{rows.slice(0, 200).map((r) => (
                <tr key={r.line} className={r.errors.length > 0 || r.duplicate ? 'is-current' : undefined}>
                  <td>{r.line}</td>
                  <td>{r.tx ? formatDate(r.tx.date) : '—'}</td>
                  <td>{r.tx ? TYPE_LABELS[r.tx.type] : '—'}</td>
                  <td>{r.tx?.code ?? '—'}</td>
                  <td>{r.tx ? formatNumber(r.tx.shares, 0) : '—'}</td>
                  <td>{r.tx ? `${formatNumber(r.tx.price, 2)}${r.tx.currency ? ` ${r.tx.currency}` : ''}` : '—'}</td>
                  <td>{r.errors.length > 0 ? r.errors.join(';') : r.duplicate ? '疑似重複' : '可匯入'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {dups.length > 0 && (
            <label className="checkbox-row">
              <input type="checkbox" checked={includeDuplicates}
                     onChange={(e) => setIncludeDuplicates(e.target.checked)} />
              仍要匯入疑似重複的 {dups.length} 筆
            </label>
          )}
          <div className="portfolio__actions">
            <button type="button" disabled={valid.length === 0} onClick={() => {
              onImport(valid.map((r) => r.tx!))
              if (Object.keys(mapping.columns).length > 0 || Object.keys(mapping.typeAliases).length > 0) {
                saveCsvMapping(headerSignature(text!), mapping)
              }
              setStatus(`已匯入 ${valid.length} 筆交易。`)
              setText(null)
            }}>確認匯入 {valid.length} 筆</button>
            <button type="button" className="is-ghost" onClick={() => setText(null)}>取消</button>
          </div>
        </div>
      )}
    </section>
  )
}
