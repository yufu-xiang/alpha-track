/** 歷史股災壓力測試(計劃書 STRESS-01)。計算在 lib/stress.ts 與 lib/backtest.ts。 */
import { useEffect, useState } from 'react'
import { loadData, loadDetail, loadDetailCached } from '../../data/loader'
import { dayToIso, isoToDay, toDated, type DatedValue } from '../../lib/analytics'
import { runBacktest } from '../../lib/backtest'
import { toAssetData } from '../../lib/backtestData'
import { formatDate, formatMoney, formatPercent } from '../../lib/format'
import { analyzePositions } from '../../lib/portfolio'
import { loadPortfolio } from '../../lib/portfolioStore'
import { isExcluded } from '../../lib/quality'
import {
  CRISIS_PRESETS, STARTUP_GRACE_DAYS, stressTest, type StressPortfolio, type StressResult,
} from '../../lib/stress'
import type { EtfRow } from '../../types'
import { SeriesChart } from '../SeriesChart'
import { ToolPage } from './shared'

const BENCH = 'TAIEX_TR'

export function Stress() {
  const [rows, setRows] = useState<EtfRow[]>([])
  const [from, setFrom] = useState(CRISIS_PRESETS[2]!.from)
  const [to, setTo] = useState(CRISIS_PRESETS[2]!.to)
  const [preset, setPreset] = useState<string | null>('covid')
  const [portfolios, setPortfolios] = useState<{ name: string; text: string }[]>([
    { name: '全股票', text: '0050:100' },
    { name: '股六債四', text: '0050:60, 00679B:40' },
  ])
  const [withBench, setWithBench] = useState(true)
  const [monthly, setMonthly] = useState(0)
  const [results, setResults] = useState<StressResult[] | null>(null)
  const [contrib, setContrib] = useState<{ name: string; value: number; invested: number }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { void loadData().then((r) => { if (r.ok) setRows(r.rankings.etfs) }) }, [])
  const presetNote = CRISIS_PRESETS.find((p) => p.id === preset)?.note

  function fromMyPortfolio() {
    const data = loadPortfolio()
    const prices = new Map(rows.map((r) => [r.code, r.close]))
    const pos = analyzePositions(data.transactions, prices).filter((p) => p.weight !== null && p.weight > 0)
    if (pos.length === 0) { setError('「我的組合」目前沒有可估值的持倉。'); return }
    const text = pos.map((p) => `${p.code}:${(p.weight! * 100).toFixed(2)}`).join(', ')
    setPortfolios((list) => [...list.slice(0, 2), { name: '我的組合(目前比重)', text }])
  }

  async function run() {
    setError(null)
    setResults(null)
    const parsed: StressPortfolio[] = []
    for (const p of portfolios) {
      const allocations = parse(p.text)
      if (!allocations) { setError(`「${p.name}」的格式應為「代號:比重, 代號:比重」。`); return }
      parsed.push({ name: p.name, allocations })
    }
    const codes = [...new Set(parsed.flatMap((p) => p.allocations.map((a) => a.code)))]
    const bad = codes.filter((c) => rows.some((r) => r.code === c && isExcluded(r)))
    if (bad.length > 0) { setError(`${bad.join('、')} 的資料疑似有誤,不可用於壓力測試。`); return }
    setBusy(true)
    const details = await Promise.all(codes.map((c) => loadDetailCached(c)))
    const series = new Map<string, DatedValue[]>()
    details.forEach((d, i) => { if (d.ok) series.set(codes[i]!, toDated(d.detail.series)) })
    if (withBench) {
      const any = await loadDetail('0050')
      if (any.ok && any.benchmark?.start) {
        const base = isoToDay(any.benchmark.start)
        series.set(BENCH, any.benchmark.days.map((d, i) => ({ date: dayToIso(base + d), value: any.benchmark!.value[i]! })))
      }
    }
    setBusy(false)
    const list = [...parsed, ...(withBench && series.has(BENCH)
      ? [{ name: '臺灣加權報酬指數', allocations: [{ code: BENCH, weight: 1 }] }] : [])]
    setResults(list.map((p) => stressTest(p, series, from, to)))

    // 持續投入:以月度回測引擎在同一區間計算(含息、不計費)。
    if (monthly > 0) {
      const data = details.flatMap((d) => (d.ok ? [toAssetData(d.detail)] : []))
      setContrib(parsed.flatMap((p) => {
        const out = runBacktest({ allocations: p.allocations, initial: monthly, monthly,
          startMonth: from.slice(0, 7), endMonth: to.slice(0, 7), rebalance: 'none', contribution: 'target',
          dividends: 'reinvest', feeRate: 0, minFee: 0, sellTaxRate: 0 }, data)
        return out.ok ? [{ name: p.name, value: out.result.finalValue, invested: out.result.invested }] : []
      }))
    } else setContrib([])
  }

  const ok = results?.filter((r) => r.available) ?? []
  const chartRows = ok.length > 0 ? mergePaths(ok) : []

  return (
    <ToolPage title="歷史壓力測試">
      <p className="tool-mode">
        實據模式:以真實含息價格重放歷史危機期間。用現在選定的配置回頭重放是<strong>假設回溯</strong>,
        不代表當時能建構這個組合,也不預測下一次危機。
      </p>
      <div className="chart__ranges" role="toolbar" aria-label="選擇危機區間">
        {CRISIS_PRESETS.map((p) => (
          <button key={p.id} type="button" aria-pressed={preset === p.id}
                  onClick={() => { setPreset(p.id); setFrom(p.from); setTo(p.to) }}>{p.label}</button>
        ))}
      </div>
      <div className="tool-form">
        <label>觀察起日<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPreset(null) }} /></label>
        <label>觀察迄日<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPreset(null) }} /></label>
        <label>每月持續投入(選填)
          <input type="number" min={0} step={1000} value={monthly}
                 onChange={(e) => setMonthly(Number(e.target.value) || 0)} /></label>
      </div>
      {presetNote && <p className="tool-note">{presetNote} 峰值與谷底日期由實際資料計算。</p>}

      <fieldset className="tool-form">
        <legend>比較的組合(格式:代號:比重, 代號:比重;比重合計 100)</legend>
        {portfolios.map((p, i) => (
          <label key={i} className="tool-form__wide">{p.name}
            <input aria-label={`${p.name} 配置`} value={p.text}
                   onChange={(e) => setPortfolios((l) => l.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
          </label>
        ))}
        <label className="checkbox-row">
          <input type="checkbox" checked={withBench} onChange={(e) => setWithBench(e.target.checked)} />
          加入臺灣加權報酬指數
        </label>
      </fieldset>
      <div className="backtest-actions">
        <button type="button" className="primary-button" disabled={busy} onClick={() => void run()}>
          {busy ? '載入資料中…' : '開始壓力測試'}</button>
        <button type="button" onClick={fromMyPortfolio}>帶入我的組合</button>
        {portfolios.length < 3 && (
          <button type="button" onClick={() => setPortfolios((l) => [...l, { name: `組合 ${l.length + 1}`, text: '' }])}>
            + 加入組合</button>
        )}
      </div>
      {error && <p role="alert" className="error">{error}</p>}

      {results && (
        <section aria-label="壓力測試結果" className="backtest-results">
          <div className="table-wrap">
            <table>
              <thead><tr><th>組合</th><th>期內報酬</th><th>最大回撤</th><th>前高日</th><th>谷底日</th>
                <th>前高到谷底</th><th>谷底到恢復</th></tr></thead>
              <tbody>{results.map((r) => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  {r.available ? (
                    <>
                      <td>{formatPercent(r.totalReturn)}</td><td>{formatPercent(r.maxDrawdown)}</td>
                      <td>{formatDate(r.peakDate)}</td><td>{formatDate(r.troughDate)}</td>
                      <td>{r.peakToTroughDays === null ? '—' : `${r.peakToTroughDays} 天`}</td>
                      <td>{r.maxDrawdown === 0 ? '未下跌'
                        : r.recoveryDate ? `${r.troughToRecoveryDays} 天(${formatDate(r.recoveryDate)})`
                        : '截至最新資料尚未恢復'}</td>
                    </>
                  ) : <td colSpan={6}>無資料:{r.reason}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
          {chartRows.length > 0 && (
            <SeriesChart rows={chartRows} lines={ok.map((r, i) => ({ key: `p${i}`, label: r.name }))}
                         formatValue={(v) => v.toFixed(0)} label="各組合在危機區間的走勢(起點 100)" />
          )}
          {contrib.length > 0 && (
            <div className="table-wrap">
              <table>
                <caption>每月持續投入 {formatMoney(monthly)} 的結果(月底成交、含息、不計費)</caption>
                <thead><tr><th>組合</th><th>累積投入</th><th>期末資產</th></tr></thead>
                <tbody>{contrib.map((c) => (
                  <tr key={c.name}><td>{c.name}</td><td>{formatMoney(c.invested)}</td><td>{formatMoney(c.value)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <details className="tool-note">
        <summary>計算方式與限制</summary>
        <ul>
          <li>在觀察區間的第一個共同交易日依配置買進並持有,不再平衡;以日收盤含息還原價估值。</li>
          <li>最大回撤取區間內的最深跌幅;恢復是指回到該次前高,會往區間之後找到最新資料為止。</li>
          <li>ETF 的資料起點晚於區間起點 {STARTUP_GRACE_DAYS} 天以上時不計算,不以指數或其他 ETF 回填。</li>
          <li>台股大盤以臺灣加權報酬指數(含息)為準,資料自 2003 年起。</li>
        </ul>
      </details>
    </ToolPage>
  )
}

function parse(text: string): { code: string; weight: number }[] | null {
  const parts = text.split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0) return null
  const out = parts.map((p) => {
    const [code, w] = p.split(/[:：]/).map((x) => x.trim())
    return { code: (code ?? '').toUpperCase(), weight: Number(w) / 100 }
  })
  return out.every((a) => /^[A-Z0-9_]+$/.test(a.code) && a.weight > 0) ? out : null
}

function mergePaths(results: StressResult[]) {
  const map = new Map<string, Record<string, number | string>>()
  results.forEach((r, i) => r.path.forEach((p) => {
    const row = map.get(p.date) ?? { date: p.date }
    row[`p${i}`] = p.value
    map.set(p.date, row)
  }))
  return [...map.values()].sort((a, b) => String(a.date).localeCompare(String(b.date))) as
    ({ date: string } & Record<string, number | string>)[]
}
