/** 我的組合 → 投資紀律與再平衡提醒(計劃書 DISC-01)。計算在 lib/discipline.ts。 */
import { useEffect, useState } from 'react'
import {
  computeReminders, loadDiscipline, rebalancePreview, saveDiscipline,
  type DisciplineSettings, type DriftRow, type ReminderState,
} from '../lib/discipline'
import type { FeeConfig } from '../lib/fees'
import { formatMoney, formatNumber, formatPercent } from '../lib/format'
import type { EtfRow } from '../types'

const pct = (v: number) => formatPercent(v).replace('+', '')

export function DisciplinePanel({ rows, holdings, targets, cash, fees, today, plan }: {
  rows: EtfRow[]
  holdings: { code: string; shares: number; price: number | null; weight: number | null }[]
  targets: Record<string, number>
  cash: number
  fees: FeeConfig
  today: string
  plan: { name: string; shortfall: number; dayOfMonth: number } | null
}) {
  const [{ settings, state }, setStore] = useState(() => loadDiscipline())
  const [newMoney, setNewMoney] = useState(0)
  const [mode, setMode] = useState<'new-money' | 'full'>('new-money')
  useEffect(() => { saveDiscipline(settings, state) }, [settings, state])

  const setSettings = (s: Partial<DisciplineSettings>) => setStore((x) => ({ ...x, settings: { ...x.settings, ...s } }))
  const setState = (f: (s: ReminderState) => ReminderState) => setStore((x) => ({ ...x, state: f(x.state) }))

  const driftRows: DriftRow[] = holdings.flatMap((h) =>
    h.weight === null || targets[h.code] === undefined ? [] : [{ code: h.code, weight: h.weight, target: targets[h.code]! }])
  const reminders = computeReminders({ rows: driftRows, settings, today, plan, state })
  const info = new Map(rows.map((r) => [r.code, r]))
  const priced = holdings.filter((h) => h.price !== null && h.shares > 0)
  const targetsReady = priced.length > 0 && priced.every((h) => targets[h.code] !== undefined)
    && Math.abs(Object.values(targets).reduce((s, w) => s + w, 0) - 1) < 0.0005
  const preview = targetsReady ? rebalancePreview({
    holdings: priced.map((h) => ({ code: h.code, shares: h.shares, price: h.price!,
      category: info.get(h.code)?.category ?? null, isLeveraged: info.get(h.code)?.is_leveraged ?? false,
      isInverse: info.get(h.code)?.is_inverse ?? false })),
    targets, cash: Math.max(0, cash), newMoney, mode, fees, date: today,
  }) : null
  const snoozeUntil = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)

  return (
    <section className="content-panel" aria-labelledby="discipline-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">DISCIPLINE</p><h2 id="discipline-heading">紀律提醒與再平衡預覽</h2></div>
        <span>{reminders.length} 則待處理</span>
      </div>

      {reminders.length === 0 ? <p className="tool-note">目前沒有待處理的提醒。</p> : (
        <ul className="quality-flags" aria-label="提醒">
          {reminders.map((r) => (
            <li key={r.id} className="is-warning">
              <strong>{r.title}</strong>{r.detail}
              <span className="portfolio__actions">
                <button type="button" onClick={() => {
                  if (r.kind === 'review') setSettings({ lastReviewed: today })
                  setState((s) => ({ ...s, done: { ...s.done, [r.id]: true } }))
                }}>{r.kind === 'review' ? '已完成檢視' : '已讀'}</button>
                <button type="button" className="is-ghost"
                        onClick={() => setState((s) => ({ ...s, snoozed: { ...s.snoozed, [r.id]: snoozeUntil } }))}>
                  7 天後再提醒</button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <fieldset className="tool-form">
        <legend>提醒設定(皆為你自己的規則,可留空停用)</legend>
        <label>絕對偏離門檻(百分點)
          <input type="number" min={0} step={0.5} value={settings.driftAbs === null ? '' : +(settings.driftAbs * 100).toFixed(2)}
                 onChange={(e) => setSettings({ driftAbs: e.target.value === '' ? null : Number(e.target.value) / 100 })} /></label>
        <label>相對偏離門檻(%)
          <input type="number" min={0} step={5} value={settings.driftRel === null ? '' : +(settings.driftRel * 100).toFixed(2)}
                 onChange={(e) => setSettings({ driftRel: e.target.value === '' ? null : Number(e.target.value) / 100 })} /></label>
        <label>單一 ETF 比重上限(%)
          <input type="number" min={0} max={100} step={5}
                 value={settings.concentration === null ? '' : +(settings.concentration * 100).toFixed(2)}
                 onChange={(e) => setSettings({ concentration: e.target.value === '' ? null : Number(e.target.value) / 100 })} /></label>
        <label>定期檢視週期
          <select value={settings.reviewEveryMonths}
                  onChange={(e) => setSettings({ reviewEveryMonths: Number(e.target.value) as DisciplineSettings['reviewEveryMonths'] })}>
            <option value={1}>每月</option><option value={3}>每季</option>
            <option value={6}>每半年</option><option value={12}>每年</option>
          </select></label>
      </fieldset>
      <p className="detail__caveat">
        提醒只在打開網站時顯示,關閉網頁後不會推播。日期以台北時間判斷。
        絕對偏離 = 實際比重 − 目標比重;相對偏離 = 絕對偏離 ÷ 目標比重。
      </p>

      <h3>再平衡預覽</h3>
      {!targetsReady ? <p className="chart-empty">在「持倉明細與再平衡」為每一檔設定目標比例且合計 100% 後,這裡會顯示預覽。</p> : (
        <>
          <div className="tool-form">
            <label>方式
              <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="new-money">只用新資金與現金補足低配(不賣出)</option>
                <option value="full">完整再平衡(賣超配、買低配)</option>
              </select></label>
            <label>新資金
              <input type="number" min={0} step={1000} value={newMoney}
                     onChange={(e) => setNewMoney(Number(e.target.value) || 0)} /></label>
          </div>
          <p className="tool-note">可用現金:{formatMoney(Math.max(0, cash))}(來自交易紀錄中的存入與賣出、配息)。</p>
          {preview && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>標的</th><th>操作</th><th>股數</th><th>金額</th><th>手續費</th><th>交易稅</th>
                  <th>操作前</th><th>操作後</th><th>目標</th></tr></thead>
                <tbody>
                  {priced.map((h) => {
                    const t = preview.trades.find((x) => x.code === h.code)
                    return (
                      <tr key={h.code}>
                        <td>{h.code}</td><td>{t ? (t.side === 'buy' ? '買進' : '賣出') : '維持'}</td>
                        <td>{t ? formatNumber(t.shares, 0) : '—'}</td><td>{t ? formatMoney(t.amount) : '—'}</td>
                        <td>{t ? formatMoney(t.fee) : '—'}</td><td>{t ? formatMoney(t.tax) : '—'}</td>
                        <td>{pct(preview.before[h.code] ?? 0)}</td><td>{pct(preview.after[h.code] ?? 0)}</td>
                        <td>{pct(targets[h.code] ?? 0)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {preview && <p className="tool-note">估算交易成本 {formatMoney(preview.costs)},剩餘現金 {formatMoney(preview.cashLeft)}。
            以最近收盤價與整股估算,不含盤中價差;這是試算,不會下單。</p>}
        </>
      )}
    </section>
  )
}
