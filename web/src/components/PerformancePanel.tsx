/** 我的組合 → 投資績效(計劃書 PERF-01)。計算在 lib/performance.ts。 */
import { useEffect, useMemo, useState } from 'react'
import { loadDetailCached, loadGlobalDetail } from '../data/loader'
import { dayToIso, isoToDay } from '../lib/analytics'
import { toDated, type DatedValue } from '../lib/analytics'
import { formatDate, formatMoney, formatNumber, formatPercent } from '../lib/format'
import { computePerformance, simulateBenchmark, type PerformanceOutcome } from '../lib/performance'
import { isExternalFlow, type Transaction } from '../lib/portfolio'
import type { EtfRow } from '../types'
import { MetricInfo } from './MetricInfo'
import { SeriesChart } from './SeriesChart'

export function PerformancePanel({ transactions, rows, asOf }: {
  transactions: Transaction[]
  rows: EtfRow[]
  asOf: string | null
}) {
  const codes = useMemo(() => [...new Set(transactions
    .filter((t) => !isExternalFlow(t)).map((t) => t.code))].sort(), [transactions])
  const [benchCode, setBenchCode] = useState('0050')
  const [closes, setCloses] = useState<Map<string, DatedValue[]> | null>(null)
  const [bench, setBench] = useState<DatedValue[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const codesKey = codes.join(',')
  useEffect(() => {
    let cancelled = false
    const list = codesKey ? codesKey.split(',') : []
    setCloses(null)
    // 外幣標的用「原幣收盤 × 當日或之前最近一筆匯率」的台幣收盤。
    void Promise.all(list.map(async (c): Promise<DatedValue[] | null> => {
      if (c.includes(':')) {
        const g = await loadGlobalDetail(c)
        if (!g?.series.start) return null
        const base = isoToDay(g.series.start)
        return g.series.days.map((d, i) => ({ date: dayToIso(base + d), value: g.series.close[i]! * g.series.fx[i]! }))
      }
      const r = await loadDetailCached(c)
      return r.ok ? toDated(r.detail.series, 'close') : null
    })).then((results) => {
      if (cancelled) return
      const map = new Map<string, DatedValue[]>()
      const failed: string[] = []
      results.forEach((r, i) => {
        if (r) map.set(list[i]!, r)
        else failed.push(list[i]!)
      })
      setLoadError(failed.length > 0 ? `查不到 ${failed.join('、')} 的歷史價格。` : null)
      setCloses(map)
    })
    return () => { cancelled = true }
  }, [codesKey])

  useEffect(() => {
    let cancelled = false
    setBench(null)
    void loadDetailCached(benchCode).then((r) => {
      if (!cancelled) setBench(r.ok ? toDated(r.detail.series, 'adj') : [])
    })
    return () => { cancelled = true }
  }, [benchCode])

  const outcome: PerformanceOutcome | null = useMemo(() => (closes && asOf && !loadError
    ? computePerformance(transactions, closes, asOf) : null), [closes, asOf, transactions, loadError])
  const result = outcome?.ok ? outcome.result : null
  const sim = useMemo(() => (result && bench && bench.length > 0 && asOf
    ? simulateBenchmark(result.flows, bench, asOf) : null), [result, bench, asOf])

  return (
    <section className="content-panel" aria-labelledby="performance-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">PERFORMANCE</p><h2 id="performance-heading">投資績效</h2></div>
        <span>{asOf ? `估值至 ${formatDate(asOf)} 收盤` : '等待資料日期'}</span>
      </div>

      {loadError && <p role="alert" className="error">{loadError}</p>}
      {outcome && !outcome.ok && <p className="chart-empty">{outcome.error}</p>}
      {!outcome && !loadError && <p className="chart-empty">載入歷史價格中…</p>}

      {result && (
        <>
          <p className={result.mode === 'ledger' ? 'tool-note' : 'detail__caveat'} role="note">
            {result.mode === 'ledger'
              ? '現金帳模式:外部現金流只有你記錄的「存入/提領」;買賣、配息與分割是組合內部的事件。總資產 = 持股市值 + 現金。'
              : '估算模式:帳本沒有記錄存入/提領,因此把每筆買進視為投入、賣出與配息視為提領。若要精確區分新增本金與投資報酬,請在交易紀錄新增「存入現金」。'}
            {' '}涵蓋期間 {formatDate(result.startDate)} – {formatDate(result.endDate)}。
          </p>
          {result.negativeCash && (
            <p className="detail__caveat" role="alert">
              現金曾經為負數,代表可能漏記了存入。績效數字僅供參考。
            </p>
          )}
          <dl className="cards">
            <Card label="總資產" value={formatMoney(result.totalAssets)} />
            <Card label="累積淨投入" value={formatMoney(result.netInvested)} />
            <Card label="投資損益" value={formatMoney(result.totalAssets - result.netInvested)} />
            {result.mode === 'ledger' && <Card label="現金" value={formatMoney(result.cash)} />}
            <Card label="累積報酬(TWR)" term="twr" value={formatPercent(result.twrTotal)} />
            <Card label="年化報酬(TWR)" term="twr"
                  value={result.twrCagr === null ? '未滿一年' : formatPercent(result.twrCagr)} />
            <Card label="XIRR" term="xirr" value={result.xirr === null ? '無法求解' : formatPercent(result.xirr)} />
            <Card label="最大回撤(TWR)" term="mdd" value={formatPercent(result.maxDrawdown)} />
            <Card label="已實現損益" value={formatMoney(result.realized)} />
            <Card label="累積配息(淨額)" value={formatMoney(result.dividends)} />
            <Card label="交易成本" value={formatMoney(result.fees + result.taxes)} />
          </dl>

          <h3>總資產與累積淨投入</h3>
          <SeriesChart rows={result.points.map((p) => ({ date: p.date, assets: p.assets, invested: p.netInvested }))}
                       lines={[{ key: 'assets', label: '總資產' }, { key: 'invested', label: '累積淨投入' }]}
                       formatValue={(v) => formatMoney(v)} label="總資產與累積淨投入的走勢" />

          <h3>標準化績效(TWR,起點 100)</h3>
          <SeriesChart rows={result.points.map((p) => ({ date: p.date, twr: p.twrIndex * 100 }))}
                       lines={[{ key: 'twr', label: '我的組合' }]}
                       formatValue={(v) => formatNumber(v, 0)} label="排除外部現金流的標準化績效" />

          <div className="table-wrap">
            <table>
              <thead><tr><th>年度</th><th>時間加權報酬</th></tr></thead>
              <tbody>
                {result.annual.map((a) => (
                  <tr key={a.year}><td>{a.year}{a.partial ? '(不滿一年)' : ''}</td>
                    <td className={a.twr > 0 ? 'gain' : a.twr < 0 ? 'loss' : ''}>{formatPercent(a.twr)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3>與基準比較</h3>
          <div className="tool-form">
            <label>基準 ETF
              <select value={benchCode} onChange={(e) => setBenchCode(e.target.value)}>
                {rows.filter((r) => !r.is_leveraged && !r.is_inverse).map((r) => (
                  <option key={r.code} value={r.code}>{r.code} {r.name}</option>
                ))}
              </select>
            </label>
          </div>
          {sim ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th></th><th>我的組合</th><th>同樣現金流投入 {benchCode}</th></tr></thead>
                <tbody>
                  <tr><td>期末資產</td><td>{formatMoney(result.totalAssets)}</td><td>{formatMoney(sim.finalValue)}</td></tr>
                  <tr><td>XIRR</td><td>{formatPercent(result.xirr)}</td><td>{formatPercent(sim.xirr)}</td></tr>
                  <tr><td>同期間累積報酬(TWR)</td><td>{formatPercent(result.twrTotal)}</td><td>{formatPercent(sim.twrTotal)}</td></tr>
                </tbody>
              </table>
            </div>
          ) : <p className="chart-empty">{bench === null ? '載入基準中…' : `${benchCode} 在這段期間沒有足夠的價格資料。`}</p>}
          {sim?.shortfall && (
            <p className="detail__caveat">提領金額曾超過基準部位,基準模擬在那之後不完整。</p>
          )}
          <p className="detail__caveat">
            以當日收盤價估值;現金流視為收盤後發生。基準模擬使用相同日期與金額的外部現金流投入含息還原價,
            不計交易成本。過去績效不代表未來。
          </p>
        </>
      )}
    </section>
  )
}

function Card({ label, value, term }: { label: string; value: string; term?: string }) {
  return (
    <div className="card">
      <dt>{label}{term && <> <MetricInfo termId={term} /></>}</dt>
      <dd>{value}</dd>
    </div>
  )
}
