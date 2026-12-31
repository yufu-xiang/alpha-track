/** 我的組合 → CSV 匯入交易(計劃書 PLAN-01)。預覽、驗證、重複警示,確認後才寫入。 */
import { useState } from 'react'
import { CSV_TEMPLATE, importCsv, type ImportRow } from '../lib/csvImport'
import { formatDate, formatNumber } from '../lib/format'
import type { Transaction } from '../lib/portfolio'

export function CsvImportPanel({ transactions, onImport }: {
  transactions: Transaction[]
  onImport: (txs: Transaction[]) => void
}) {
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [includeDuplicates, setIncludeDuplicates] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  function read(file: File) {
    setStatus(null)
    void file.text().then((text) => {
      const r = importCsv(text, transactions)
      if (!r.ok) { setError(r.error); setRows(null); return }
      setError(null)
      setRows(r.rows)
    }).catch(() => setError('無法讀取檔案。'))
  }

  function downloadTemplate() {
    const blob = new Blob([`﻿${CSV_TEMPLATE}`], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'alpha-track-transactions-template.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const valid = rows?.filter((r) => r.tx && (includeDuplicates || !r.duplicate)) ?? []
  const errors = rows?.filter((r) => r.errors.length > 0) ?? []
  const dups = rows?.filter((r) => r.duplicate) ?? []

  return (
    <section className="content-panel" aria-labelledby="csv-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">CSV IMPORT</p><h2 id="csv-heading">從 CSV 匯入交易</h2></div>
      </div>
      <p className="tool-note">
        支援常見的中英文欄名(日期、類別/買賣別、代號、股數、價格、手續費、交易稅)與民國年日期。
        先預覽,確認後才寫入;與既有交易相同的列預設不匯入。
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
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {status && <p role="status" className="portfolio__notice">{status}</p>}
      {rows && (
        <div className="portfolio-import-preview" aria-label="CSV 匯入預覽">
          <p>共 {rows.length} 列:可匯入 {rows.filter((r) => r.tx && !r.duplicate).length} 筆、
            疑似重複 {dups.length} 筆、錯誤 {errors.length} 筆。</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>列</th><th>日期</th><th>類型</th><th>代號</th><th>股數</th><th>價格/金額</th><th>狀態</th></tr></thead>
              <tbody>{rows.slice(0, 200).map((r) => (
                <tr key={r.line} className={r.errors.length > 0 || r.duplicate ? 'is-current' : undefined}>
                  <td>{r.line}</td>
                  <td>{r.tx ? formatDate(r.tx.date) : '—'}</td>
                  <td>{r.tx?.type ?? '—'}</td>
                  <td>{r.tx?.code ?? '—'}</td>
                  <td>{r.tx ? formatNumber(r.tx.shares, 0) : '—'}</td>
                  <td>{r.tx ? formatNumber(r.tx.price, 2) : '—'}</td>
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
              setStatus(`已匯入 ${valid.length} 筆交易。`)
              setRows(null)
            }}>確認匯入 {valid.length} 筆</button>
            <button type="button" className="is-ghost" onClick={() => setRows(null)}>取消</button>
          </div>
        </div>
      )}
    </section>
  )
}
