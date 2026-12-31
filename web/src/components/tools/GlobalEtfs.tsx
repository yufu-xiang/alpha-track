/** 全球 ETF 與多幣別(計劃書 GLOBAL-01)。資料由 pipeline/global_etfs.py 產生。 */
import { useEffect, useMemo, useState } from 'react'
import { dayToIso, isoToDay } from '../../lib/analytics'
import { convertSeries } from '../../lib/fx'
import { afterTaxSeries, trailing } from '../../lib/withholding'
import { loadGlobal, loadGlobalDetail, type GlobalData, type GlobalEtfRow, type GlobalReturns } from '../../data/loader'
import { formatDate, formatNumber, formatPercent } from '../../lib/format'
import { globalSeries } from '../../lib/fx'
import { SeriesChart } from '../SeriesChart'
import { ToolPage } from './shared'

const PERIODS: [keyof GlobalReturns, string][] = [
  ['M1', '一月'], ['M3', '三月'], ['YTD', '今年以來'], ['Y1', '一年'], ['Y3', '三年'], ['Y5', '五年'], ['Y10', '十年'],
]

export function GlobalEtfs() {
  const [data, setData] = useState<GlobalData | null | undefined>(undefined)
  const [base, setBase] = useState<'TWD' | 'local'>('TWD')
  const [open, setOpen] = useState<string | null>(null)
  const [taxPct, setTaxPct] = useState(0)
  useEffect(() => { void loadGlobal().then(setData) }, [])
  const fx = data?.fx_last.USD

  return (
    <ToolPage title="全球 ETF(多幣別)">
      <p className="tool-mode">
        以原幣與新台幣兩種基準比較海外上市的廣泛市場 ETF。這份清單只是支援範例,不是推薦名單。
      </p>
      {data === undefined ? <p className="chart-empty">載入中…</p>
        : data === null ? <p className="chart-empty">全球 ETF 資料暫時無法載入(可能尚未產生)。</p>
        : (
          <>
            <div className="chart__ranges" role="toolbar" aria-label="報酬計算幣別">
              <button type="button" aria-pressed={base === 'TWD'} onClick={() => setBase('TWD')}>新台幣計價</button>
              <button type="button" aria-pressed={base === 'local'} onClick={() => setBase('local')}>原幣計價</button>
            </div>
            {fx && <p className="tool-note">
              美元兌新台幣 {formatNumber(fx.rate, 3)}({formatDate(fx.date)},{data.fx_source})。
            </p>}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>識別碼</th><th>名稱</th><th>幣別</th><th>收盤(原幣)</th>
                    {PERIODS.map(([, label]) => <th key={label}>{label}</th>)}<th>資料起點</th><th /></tr>
                </thead>
                <tbody>
                  {data.etfs.map((e) => {
                    const r = base === 'TWD' ? e.returns_twd : e.returns_local
                    return (
                      <tr key={e.id}>
                        <td>{e.id}</td><td>{e.name}</td><td>{e.currency}</td>
                        <td>{formatNumber(e.close, 2)}<small> ({formatDate(e.last_date)})</small></td>
                        {PERIODS.map(([k]) => <td key={k} className={tone(r[k] ?? null)}>{formatPercent(r[k] ?? null)}</td>)}
                        <td>{formatDate(base === 'TWD' ? e.twd_start : e.data_start)}</td>
                        <td><button type="button" aria-expanded={open === e.id}
                                    onClick={() => setOpen(open === e.id ? null : e.id)}>
                          {open === e.id ? '收合' : '走勢'}</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {open && <GlobalChart row={data.etfs.find((e) => e.id === open)!} />}

            <h3>股息預扣稅後估算(自訂假設)</h3>
            <div className="tool-form">
              <label>股息預扣稅率(%)
                <input type="number" min={0} max={100} step={5} value={taxPct}
                       onChange={(e) => setTaxPct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />
              </label>
            </div>
            {taxPct > 0 ? <AfterTax etfs={data.etfs} taxRate={taxPct / 100} base={base} />
              : <p className="tool-note">輸入你適用的預扣稅率(例如依你的稅務身分與相關租稅協定),
                  即可估算只把稅後配息再投入時的報酬。本站不判斷任何人的實際稅率。</p>}
          </>
        )}
      <details className="tool-note" open>
        <summary>資料與限制</summary>
        <ul>
          <li>價格與含息還原價來自 FinMind 的美股資料(資料商已調整配息與分割),本站不自行還原。</li>
          <li>台幣報酬 = 原幣含息價格 × 當天或之前最近一筆臺灣銀行即期買賣中價;不用之後或最新的匯率回填歷史。沒有匯率的日期不計算(臺銀資料自 2006 年起)。</li>
          <li>時差:美股收盤是台北隔天清晨,而匯率以台北日期記錄,同一日期的價格與匯率約差半天,屬近似。</li>
          <li>股息預扣稅:資料商的還原價假設配息全額再投入。非美國稅務居民的美股配息通常會被預扣,實際到手報酬會較低;本站不假設個人稅率,稅後估算只依你輸入的稅率,由還原價與價格的差異反推每次配息,屬近似。</li>
          <li>識別碼採「市場:代號」,台股 ETF 的網址、收藏與備份都不受影響。這些標的可在「投資組合回測」以識別碼加入(台幣計價、配息再投入),也可在「我的組合」記錄交易(原幣價格與成交匯率)。</li>
        </ul>
      </details>
    </ToolPage>
  )
}

function GlobalChart({ row }: { row: GlobalEtfRow }) {
  const [rows, setRows] = useState<{ date: string; local: number; twd: number }[] | null>(null)
  useEffect(() => {
    let cancelled = false
    setRows(null)
    void loadGlobalDetail(row.id).then((d) => {
      if (cancelled || !d) { if (!cancelled) setRows([]); return }
      const { local, twd } = globalSeries(d)
      const byDate = new Map(twd.map((p) => [p.date, p.value]))
      const l0 = local[0]?.value ?? 1
      const t0 = twd[0]?.value ?? 1
      setRows(local.filter((p) => byDate.has(p.date)).map((p) => ({
        date: p.date, local: (p.value / l0) * 100, twd: (byDate.get(p.date)! / t0) * 100,
      })))
    })
    return () => { cancelled = true }
  }, [row.id])
  if (rows === null) return <p className="chart-empty">載入走勢中…</p>
  if (rows.length === 0) return <p className="chart-empty">沒有可繪製的走勢資料。</p>
  return (
    <section aria-label={`${row.id} 走勢`}>
      <h3>{row.id} {row.name}:原幣與台幣含息走勢(起點 100)</h3>
      <SeriesChart rows={rows} lines={[{ key: 'local', label: `${row.currency} 計價` }, { key: 'twd', label: '新台幣計價' }]}
                   formatValue={(v) => v.toFixed(0)} label={`${row.id} 以原幣與新台幣計價的含息走勢`} />
    </section>
  )
}

function AfterTax({ etfs, taxRate, base }: { etfs: GlobalEtfRow[]; taxRate: number; base: 'TWD' | 'local' }) {
  const [details, setDetails] = useState<Map<string, Awaited<ReturnType<typeof loadGlobalDetail>>> | null>(null)
  const ids = etfs.map((e) => e.id).join(',')
  useEffect(() => {
    let cancelled = false
    const list = ids.split(',')
    void Promise.all(list.map((id) => loadGlobalDetail(id))).then((r) => {
      if (!cancelled) setDetails(new Map(r.map((d, i) => [list[i]!, d])))
    })
    return () => { cancelled = true }
  }, [ids])
  const rows = useMemo(() => etfs.map((e) => {
    const d = details?.get(e.id)
    if (!d?.series.start) return { e, gross: null, net: null }
    const b = isoToDay(d.series.start)
    const dates = d.series.days.map((x) => dayToIso(b + x))
    const fx = dates.map((date, i) => ({ date, value: d.series.fx[i]! }))
    const toBase = (s: { date: string; value: number }[]) => (base === 'TWD' ? convertSeries(s, fx) : s)
    const gross = toBase(dates.map((date, i) => ({ date, value: d.series.adj[i]! })))
    const net = toBase(afterTaxSeries(dates, d.series.close, d.series.adj, taxRate))
    return { e, gross, net }
  }), [etfs, details, taxRate, base])
  if (!details) return <p className="chart-empty">載入價格序列中…</p>
  const cell = (s: { date: string; value: number }[] | null, y: number) => {
    const r = s ? trailing(s, y) : null
    return r === null ? '—' : formatPercent(y > 1 ? r.annualized : r.total)
  }
  return (
    <div className="table-wrap">
      <table>
        <caption>{base === 'TWD' ? '新台幣' : '原幣'}計價;一年為累積報酬,三年以上為年化</caption>
        <thead><tr><th>識別碼</th><th>一年(稅前)</th><th>一年(稅後估算)</th><th>五年年化(稅前)</th>
          <th>五年年化(稅後估算)</th><th>十年年化(稅前)</th><th>十年年化(稅後估算)</th></tr></thead>
        <tbody>{rows.map(({ e, gross, net }) => (
          <tr key={e.id}><td>{e.id}</td>
            <td>{cell(gross, 1)}</td><td>{cell(net, 1)}</td>
            <td>{cell(gross, 5)}</td><td>{cell(net, 5)}</td>
            <td>{cell(gross, 10)}</td><td>{cell(net, 10)}</td></tr>
        ))}</tbody>
      </table>
    </div>
  )
}

function tone(v: number | null): string {
  return v === null || v === 0 ? '' : v > 0 ? 'gain' : 'loss'
}
