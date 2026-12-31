/**
 * 通用的時間序列折線圖(回測、滾動報酬、壓力測試共用)。
 * 沿用 CompareChart 的視覺:同一組色票、虛線作為顏色之外的第二重編碼、共用 tooltip。
 */
import {
  CartesianGrid, Curve, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { isoToDay, dayToIso } from '../lib/analytics'
import { formatDate } from '../lib/format'
import { ChartTooltip } from './ChartTooltip'
import { DASHES } from './CompareChart'

export interface SeriesLine {
  key: string
  label: string
}

export interface SeriesRow {
  date: string
  [key: string]: number | string | null
}

export function SeriesChart({ rows, lines, formatValue, label, height = 300, zeroLine = false }: {
  rows: SeriesRow[]
  lines: SeriesLine[]
  formatValue: (v: number) => string
  /** 給螢幕閱讀器的圖表摘要 */
  label: string
  height?: number
  zeroLine?: boolean
}) {
  if (rows.length === 0) return <p className="chart-empty">沒有可繪製的資料。</p>
  const data = rows.map((r) => ({ ...r, day: isoToDay(r.date) }))
  const values = lines.flatMap((l) => rows.map((r) => r[l.key]))
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const lo = Math.min(...values, zeroLine ? 0 : Infinity)
  const hi = Math.max(...values, zeroLine ? 0 : -Infinity)
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1
  return (
    <figure className="chart">
      <div className="chart-canvas" role="img" aria-label={label}>
        <ResponsiveContainer width="100%" height={height} minWidth={0}
                             initialDimension={{ width: 760, height }}>
          <LineChart data={data} margin={{ top: 12, right: 12, bottom: 4, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 5" />
            <XAxis dataKey="day" type="number" domain={['dataMin', 'dataMax']}
                   tickFormatter={(day) => dayToIso(Number(day)).slice(0, 7).replace('-', '/')}
                   tick={{ fill: 'var(--fg-muted)', fontSize: 11 }}
                   axisLine={false} tickLine={false} minTickGap={48} />
            <YAxis domain={[lo - pad, hi + pad]} width={64}
                   tickFormatter={(v) => formatValue(Number(v))}
                   tick={{ fill: 'var(--fg-muted)', fontSize: 11 }}
                   axisLine={false} tickLine={false} tickCount={5} />
            {zeroLine && <ReferenceLine y={0} stroke="var(--border-strong)" />}
            <Tooltip content={
              <ChartTooltip formatLabel={(day) => formatDate(dayToIso(Number(day)))}
                            formatValue={(v) => formatValue(v)} />
            } cursor={{ stroke: 'var(--fg-muted)', strokeDasharray: '3 4' }} />
            {lines.map((line, index) => (
              <Line key={line.key} type="linear" dataKey={line.key} name={line.label}
                    stroke={`var(--s${index})`} strokeWidth={2.2} dot={false}
                    activeDot={{ r: 4 }} connectNulls={false}
                    shape={(props) => (
                      <Curve {...props} className={`chart__line chart__line--s${index}`}
                             strokeDasharray={DASHES[index % DASHES.length]} />
                    )} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="chart__legend chart__legend--comparison">
        {lines.map((line, index) => (
          <span key={line.key} className={`chart__key chart__key--s${index}`}>{line.label}</span>
        ))}
        <span className="chart__note">
          {formatDate(rows[0]!.date)} – {formatDate(rows.at(-1)!.date)}
        </span>
      </figcaption>
    </figure>
  )
}
