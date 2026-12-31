/** 個股頁的滾動報酬(計劃書 ROLL-01)。計算在 lib/rolling.ts。 */
import { useMemo, useState } from 'react'
import { dayToIso, isoToDay, toDated, type DatedValue } from '../lib/analytics'
import { formatDate, formatPercent } from '../lib/format'
import { histogram, matchWindows, rollingStats, rollingWindows } from '../lib/rolling'
import type { BenchmarkSeries, Series } from '../types'
import { MetricInfo } from './MetricInfo'
import { SeriesChart } from './SeriesChart'

const HORIZONS = [1, 3, 5, 10, 15] as const

function benchmarkDated(b: BenchmarkSeries): DatedValue[] {
  if (!b.start) return []
  const base = isoToDay(b.start)
  return b.days.map((d, i) => ({ date: dayToIso(base + d), value: b.value[i]! }))
}

export function RollingReturns({ series, benchmark, dataStart, listingDate }: {
  series: Series
  /** 只有適用台股大盤比較的標的才傳入 */
  benchmark: BenchmarkSeries | null
  dataStart: string | null
  listingDate: string | null
}) {
  const [years, setYears] = useState<number>(5)
  const model = useMemo(() => {
    const windows = rollingWindows(toDated(series), years)
    const benchWindows = benchmark ? matchWindows(windows, rollingWindows(benchmarkDated(benchmark), years)) : []
    const stats = rollingStats(windows)
    const benchStats = benchmark
      ? rollingStats(benchWindows.filter((w): w is NonNullable<typeof w> => w !== null)) : null
    const rows = windows.map((w, i) => ({
      date: w.end,
      etf: w.annualized,
      bench: benchWindows[i]?.annualized ?? null,
    }))
    const bins = histogram(windows.flatMap((w) => (w.annualized === null ? [] : [w.annualized])), 10)
    return { windows, stats, benchStats, rows, bins }
  }, [series, benchmark, years])

  const { stats, benchStats } = model
  const maxBin = Math.max(1, ...model.bins.map((b) => b.count))

  return (
    <section className="content-panel content-panel--chart" aria-labelledby="rolling-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">ROLLING RETURNS</p>
          <h2 id="rolling-heading">滾動報酬 <MetricInfo termId="rolling_return" /></h2></div>
        <span>每月起點、持有 {years} 年的年化含息報酬</span>
      </div>
      <div className="chart__ranges" role="toolbar" aria-label="選擇持有年數">
        {HORIZONS.map((h) => (
          <button key={h} type="button" aria-pressed={h === years} onClick={() => setYears(h)}>
            {h} 年
          </button>
        ))}
      </div>

      {stats.count === 0 ? (
        <p className="chart-empty">
          資料自 {formatDate(dataStart)} 起,不足一個完整的 {years} 年窗口,因此沒有樣本 ——
          不縮短期間湊數字。
        </p>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>統計(年化)</th><th>本檔</th>{benchStats && <th>臺灣加權報酬指數</th>}</tr>
              </thead>
              <tbody>
                <tr><td>窗口數</td><td>{stats.count}</td>{benchStats && <td>{benchStats.count}</td>}</tr>
                <tr><td>最佳</td><td>{formatPercent(stats.best!.annualized)}
                  <small> ({formatDate(stats.best!.start)} 起)</small></td>
                  {benchStats && <td>{formatPercent(benchStats.best?.annualized ?? null)}</td>}</tr>
                <tr><td>最差</td><td>{formatPercent(stats.worst!.annualized)}
                  <small> ({formatDate(stats.worst!.start)} 起)</small></td>
                  {benchStats && <td>{formatPercent(benchStats.worst?.annualized ?? null)}</td>}</tr>
                <tr><td>中位數</td><td>{formatPercent(stats.median)}</td>
                  {benchStats && <td>{formatPercent(benchStats.median)}</td>}</tr>
                <tr><td>第 10 – 90 百分位</td>
                  <td>{formatPercent(stats.p10)} ~ {formatPercent(stats.p90)}</td>
                  {benchStats && <td>{formatPercent(benchStats.p10)} ~ {formatPercent(benchStats.p90)}</td>}</tr>
                <tr><td>歷史正報酬窗口比例</td>
                  <td>{formatPercent(stats.positiveShare, 0).replace('+', '')}</td>
                  {benchStats && <td>{formatPercent(benchStats.positiveShare, 0).replace('+', '')}</td>}</tr>
              </tbody>
            </table>
          </div>

          <SeriesChart rows={model.rows} zeroLine
                       lines={[{ key: 'etf', label: '本檔' },
                         ...(benchmark ? [{ key: 'bench', label: '臺灣加權報酬指數' }] : [])]}
                       formatValue={(v) => formatPercent(v, 0)}
                       label={`持有 ${years} 年的滾動年化報酬,依窗口結束日排列`} />

          <figure className="rolling-histogram" aria-label="滾動年化報酬的分布">
            <figcaption>分布(本檔,{stats.count} 個窗口)</figcaption>
            <ul>
              {model.bins.map((b) => (
                <li key={b.from}>
                  <span>{formatPercent(b.from, 0)} ~ {formatPercent(b.to, 0)}</span>
                  <i style={{ width: `${(b.count / maxBin) * 100}%` }} aria-hidden="true" />
                  <b>{b.count}</b>
                </li>
              ))}
            </ul>
          </figure>
        </>
      )}

      <p className="detail__caveat">
        每個月底當一次起點、往後持有 {years} 年;起訖都取月底最後一個交易日的含息還原價。
        相鄰窗口高度重疊、彼此不獨立 ——「歷史正報酬比例」描述的是過去,不是未來會賺錢的機率。
        {listingDate && dataStart && dataStart > listingDate
          && ` 本站資料自 ${formatDate(dataStart)} 起,晚於掛牌日,更早的窗口不在統計內。`}
      </p>
    </section>
  )
}
