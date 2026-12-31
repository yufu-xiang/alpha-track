/** 我的組合 → 定期投資計畫(計劃書 PLAN-01)。計算在 lib/plan.ts。 */
import { useMemo, useState } from 'react'
import type { FeeConfig } from '../lib/fees'
import { formatMoney, formatNumber, formatPercent } from '../lib/format'
import {
  loadPlans, planProgress, savePlans, suggestPurchases, type InvestmentPlan, type PurchaseSuggestion,
} from '../lib/plan'
import type { Transaction } from '../lib/portfolio'
import type { EtfRow } from '../types'

export function PlanPanel({ transactions, rows, fees, marketValues, today, onAddTransactions, onPlansChange }: {
  transactions: Transaction[]
  rows: EtfRow[]
  fees: FeeConfig
  marketValues: Map<string, number>
  today: string
  onAddTransactions: (txs: Transaction[]) => void
  onPlansChange?: (plans: InvestmentPlan[]) => void
}) {
  const [plans, setPlans] = useState<InvestmentPlan[]>(() => loadPlans())
  const [editing, setEditing] = useState<InvestmentPlan | null>(null)
  const [selected, setSelected] = useState<string | null>(() => loadPlans()[0]?.id ?? null)
  const [rule, setRule] = useState<'target' | 'underweight'>('target')
  const [wholeShares, setWholeShares] = useState(true)
  const [preview, setPreview] = useState<PurchaseSuggestion[] | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const prices = useMemo(() => new Map(rows.map((r) => [r.code, r.close])), [rows])
  const plan = plans.find((p) => p.id === selected) ?? null
  const month = today.slice(0, 7)
  const progress = plan ? planProgress(plan, transactions, month) : null
  const current = progress?.months.at(-1)

  function persist(next: InvestmentPlan[]) {
    setPlans(next)
    if (!savePlans(next)) setStatus('無法儲存計畫(瀏覽器可能停用了本機儲存)。')
    onPlansChange?.(next)
  }

  function saveEditing() {
    if (!editing) return
    const total = Object.values(editing.allocations).reduce((s, w) => s + w, 0)
    if (Math.abs(total - 1) > 1e-6) { setStatus(`配置合計必須為 100%,目前是 ${formatNumber(total * 100, 1)}%。`); return }
    const next = plans.some((p) => p.id === editing.id)
      ? plans.map((p) => (p.id === editing.id ? editing : p)) : [...plans, editing]
    persist(next)
    setSelected(editing.id)
    setEditing(null)
    setStatus('計畫已儲存。修改計畫不會改動已完成的交易。')
  }

  function confirmPreview() {
    if (!preview) return
    const date = today
    onAddTransactions(preview.map((s, i) => ({
      id: `plan-${Date.now()}-${i}`, type: 'buy', code: s.code, date,
      shares: s.shares, price: s.price, fee: s.fee, tax: 0,
    })))
    setPreview(null)
    setStatus(`已新增 ${preview.length} 筆買進。請依實際成交價與股數編輯。`)
  }

  return (
    <section className="content-panel" aria-labelledby="plan-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">INVESTMENT PLAN</p><h2 id="plan-heading">定期投資計畫</h2></div>
        <span>{plans.length} 個計畫</span>
      </div>

      <div className="backtest-actions">
        {plans.length > 0 && (
          <label>選擇計畫
            <select value={selected ?? ''} onChange={(e) => { setSelected(e.target.value); setPreview(null) }}>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" onClick={() => setEditing({
          id: `${Date.now()}`, name: '我的計畫', monthlyAmount: 10_000, startMonth: month, dayOfMonth: 5,
          targetAmount: null, targetDate: null,
          allocations: Object.fromEntries([...marketValues.keys()].slice(0, 1).map((c) => [c, 1])),
        })}>+ 新增計畫</button>
        {plan && <button type="button" onClick={() => setEditing(plan)}>編輯計畫</button>}
        {plan && <button type="button" className="is-ghost"
                         onClick={() => { persist(plans.filter((p) => p.id !== plan.id)); setSelected(null) }}>
          刪除計畫</button>}
      </div>
      {status && <p className="portfolio__notice" role="status">{status}</p>}

      {editing && <PlanEditor plan={editing} rows={rows} onChange={setEditing}
                              onSave={saveEditing} onCancel={() => setEditing(null)} />}

      {!plan && !editing && (
        <p className="chart-empty">還沒有計畫。設定每月投入金額與目標配置,就能追蹤每月完成率。</p>
      )}

      {plan && progress && current && (
        <>
          <p className={progress.mode === 'ledger' ? 'tool-note' : 'detail__caveat'}>
            {progress.mode === 'ledger'
              ? '實際投入 = 當月「存入」− 「提領」。'
              : '帳本沒有存入/提領紀錄,實際投入以當月買進金額 − 賣出金額估算。'}
          </p>
          <dl className="cards">
            <div className="card"><dt>本月計畫</dt><dd>{formatMoney(current.planned)}</dd></div>
            <div className="card"><dt>本月實際淨投入</dt><dd>{formatMoney(current.actual)}</dd></div>
            <div className="card"><dt>本月完成率</dt>
              <dd>{current.completion === null ? '—' : formatPercent(current.completion, 0).replace('+', '')}</dd></div>
            <div className="card"><dt>本月未完成</dt><dd>{formatMoney(current.shortfall)}</dd></div>
            <div className="card"><dt>今年計畫/實際</dt>
              <dd>{formatMoney(progress.yearPlanned)} / {formatMoney(progress.yearActual)}</dd></div>
            {plan.targetAmount !== null && (
              <div className="card"><dt>目標金額</dt><dd>{formatMoney(plan.targetAmount)}
                {plan.targetDate ? `(${plan.targetDate})` : ''}</dd></div>
            )}
          </dl>
          <div className="table-wrap">
            <table>
              <thead><tr><th>月份</th><th>計畫</th><th>實際淨投入</th><th>完成率</th><th>未完成</th></tr></thead>
              <tbody>
                {[...progress.months].reverse().slice(0, 24).map((m) => (
                  <tr key={m.month}><td>{m.month}</td><td>{formatMoney(m.planned)}</td><td>{formatMoney(m.actual)}</td>
                    <td>{m.completion === null ? '—' : formatPercent(m.completion, 0).replace('+', '')}</td>
                    <td>{formatMoney(m.shortfall)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3>本月投入試算</h3>
          <div className="tool-form">
            <label>分配方式
              <select value={rule} onChange={(e) => setRule(e.target.value as typeof rule)}>
                <option value="target">依計畫配置</option>
                <option value="underweight">優先補足低配部位</option>
              </select>
            </label>
            <label>股數
              <select value={wholeShares ? 'whole' : 'odd'} onChange={(e) => setWholeShares(e.target.value === 'whole')}>
                <option value="whole">整股(無條件捨去)</option>
                <option value="odd">允許零股</option>
              </select>
            </label>
          </div>
          <button type="button" onClick={() => setPreview(suggestPurchases(
            current.shortfall > 0 ? current.shortfall : plan.monthlyAmount, plan.allocations,
            marketValues, prices, rule, fees, wholeShares))}>
            試算 {formatMoney(current.shortfall > 0 ? current.shortfall : plan.monthlyAmount)} 元的買進
          </button>
          {preview && (
            <div className="portfolio-import-preview">
              {preview.length === 0 ? <p>以目前價格與手續費,這筆金額不足以買進。</p> : (
                <>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>標的</th><th>參考價</th><th>股數</th><th>金額</th><th>手續費(估)</th></tr></thead>
                      <tbody>{preview.map((s) => (
                        <tr key={s.code}><td>{s.code}</td><td>{formatNumber(s.price, 2)}</td>
                          <td>{formatNumber(s.shares, wholeShares ? 0 : 3)}</td>
                          <td>{formatMoney(s.amount)}</td><td>{formatMoney(s.fee)}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <p className="detail__caveat">
                    參考價為最近收盤價,這只是試算,不會下單。確認後才會以今天日期寫入交易紀錄,
                    之後請依實際成交編輯。
                  </p>
                  <div className="portfolio__actions">
                    <button type="button" onClick={confirmPreview}>確認寫入交易紀錄</button>
                    <button type="button" className="is-ghost" onClick={() => setPreview(null)}>取消</button>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function PlanEditor({ plan, rows, onChange, onSave, onCancel }: {
  plan: InvestmentPlan
  rows: EtfRow[]
  onChange: (p: InvestmentPlan) => void
  onSave: () => void
  onCancel: () => void
}) {
  const entries = Object.entries(plan.allocations)
  const setAlloc = (list: [string, number][]) => onChange({ ...plan, allocations: Object.fromEntries(list) })
  return (
    <div className="portfolio-edit">
      <div className="tool-form">
        <label>名稱<input value={plan.name} onChange={(e) => onChange({ ...plan, name: e.target.value })} /></label>
        <label>每月投入
          <input type="number" min={0} step={1000} value={plan.monthlyAmount}
                 onChange={(e) => onChange({ ...plan, monthlyAmount: Number(e.target.value) || 0 })} /></label>
        <label>起始月份
          <input type="month" value={plan.startMonth} onChange={(e) => onChange({ ...plan, startMonth: e.target.value })} /></label>
        <label>每月投入日(1–28)
          <input type="number" min={1} max={28} value={plan.dayOfMonth}
                 onChange={(e) => onChange({ ...plan, dayOfMonth: Math.min(28, Math.max(1, Number(e.target.value) || 1)) })} /></label>
        <label>目標金額(選填)
          <input type="number" min={0} value={plan.targetAmount ?? ''}
                 onChange={(e) => onChange({ ...plan, targetAmount: e.target.value === '' ? null : Number(e.target.value) })} /></label>
        <label>目標日期(選填)
          <input type="date" value={plan.targetDate ?? ''}
                 onChange={(e) => onChange({ ...plan, targetDate: e.target.value || null })} /></label>
      </div>
      <table className="backtest-alloc">
        <thead><tr><th>標的</th><th>配置(%)</th><th /></tr></thead>
        <tbody>
          {entries.map(([code, w], i) => (
            <tr key={i}>
              <td><input list="plan-codes" aria-label={`計畫第 ${i + 1} 檔代號`} value={code}
                         onChange={(e) => setAlloc(entries.map((x, j) => (j === i ? [e.target.value.toUpperCase().trim(), x[1]] : x)))} /></td>
              <td><input type="number" min={0} max={100} aria-label={`計畫第 ${i + 1} 檔配置`}
                         value={+(w * 100).toFixed(2)}
                         onChange={(e) => setAlloc(entries.map((x, j) => (j === i ? [x[0], (Number(e.target.value) || 0) / 100] : x)))} /></td>
              <td><button type="button" aria-label={`移除 ${code}`}
                          onClick={() => setAlloc(entries.filter((_, j) => j !== i))}>×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="plan-codes">{rows.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</datalist>
      <div className="portfolio__actions">
        <button type="button" onClick={() => setAlloc([...entries, ['', 0]])}>+ 加入標的</button>
        <button type="button" onClick={onSave}>儲存計畫</button>
        <button type="button" className="is-ghost" onClick={onCancel}>取消</button>
      </div>
      <p className="tool-note">計畫是你自己設定的意圖,不會因為尚未達成目標就建議提高風險。</p>
    </div>
  )
}
