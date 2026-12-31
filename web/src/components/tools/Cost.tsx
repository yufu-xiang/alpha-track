/** 長期投資成本比較(計劃書 COST-01)。計算在 lib/cost.ts。 */
import { useEffect, useState } from 'react'
import { loadData, loadDetailCached } from '../../data/loader'
import { compareCosts, sensitivity, type CostScenario } from '../../lib/cost'
import { formatMoney, formatPercent } from '../../lib/format'
import type { EtfRow } from '../../types'
import { Num, Pct, Stat, ToolPage } from './shared'

interface Side { label: string; code: string; scenario: CostScenario; source: string }

export function Cost() {
  const [rows, setRows] = useState<EtfRow[]>([])
  const [initial, setInitial] = useState(1_000_000)
  const [monthly, setMonthly] = useState(10_000)
  const [gross, setGross] = useState(0.06)
  const [years, setYears] = useState(30)
  const [sides, setSides] = useState<[Side, Side]>([
    { label: '方案 A', code: '', scenario: { annualFee: 0.0085, entryFee: 0 }, source: '使用者假設' },
    { label: '方案 B', code: '', scenario: { annualFee: 0.0025, entryFee: 0 }, source: '使用者假設' },
  ])
  useEffect(() => { void loadData().then((r) => { if (r.ok) setRows(r.rankings.etfs) }) }, [])

  function update(i: 0 | 1, patch: Partial<Side>) {
    setSides((s) => {
      const next = [...s] as [Side, Side]
      next[i] = { ...next[i], ...patch }
      return next
    })
  }

  async function fromEtf(i: 0 | 1, code: string) {
    update(i, { code })
    if (!code) return
    const r = await loadDetailCached(code)
    if (r.ok && typeof r.detail.expense_ratio === 'number') {
      const fee = r.detail.expense_ratio
      const source = `${code} ${r.detail.expense_year} 年度總費用率(投信投顧公會)`
      setSides((prev) => {
        const next = [...prev] as [Side, Side]
        next[i] = { ...next[i], scenario: { ...next[i].scenario, annualFee: fee }, source }
        return next
      })
    } else {
      update(i, { source: `${code} 沒有年度總費用率資料,請自行輸入(使用者假設)` })
    }
  }

  const input = { initial, monthly, grossReturn: gross, years }
  const r = compareCosts(input, sides[0].scenario, sides[1].scenario)
  const fees = [0.0003, 0.001, 0.0025, 0.005, 0.0075, 0.01, 0.015]
  const table = sensitivity(input, fees)
  const steps = Array.from({ length: Math.floor(years / 5) }, (_, k) => (k + 1) * 5)
    .filter((y) => y <= years)

  return (
    <ToolPage title="長期投資成本比較">
      <p className="tool-mode">
        假設模式:以你輸入的年化毛報酬(扣費前)模擬,不是任何 ETF 的真實歷史,也不保證未來報酬。
      </p>
      <datalist id="cost-codes">{rows.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</datalist>
      <div className="tool-form">
        <Num label="初始本金" value={initial} step={100_000} onChange={setInitial} />
        <Num label="每月追加(第二個月起)" value={monthly} step={1_000} onChange={setMonthly} />
        <Pct label="假設年化毛報酬" value={gross} onChange={setGross} />
        <Num label="投資年數" value={years} step={1} onChange={(v) => setYears(Math.max(1, Math.min(60, v)))} />
      </div>
      <div className="backtest-strategies">
        {([0, 1] as const).map((i) => (
          <fieldset key={i} className="backtest-strategy">
            <legend>{sides[i].label}</legend>
            <div className="tool-form">
              <label>帶入 ETF 的年度總費用率(選填)
                <input list="cost-codes" value={sides[i].code}
                       onChange={(e) => void fromEtf(i, e.target.value.toUpperCase().trim())} /></label>
              <label>年度總費用率(%)
                <input type="number" min={0} step={0.01} value={+(sides[i].scenario.annualFee * 100).toFixed(4)}
                       onChange={(e) => update(i, { scenario: { ...sides[i].scenario,
                         annualFee: (Number(e.target.value) || 0) / 100 }, source: '使用者假設' })} /></label>
              <label>每次投入的交易/換匯費(%)
                <input type="number" min={0} step={0.01} value={+(sides[i].scenario.entryFee * 100).toFixed(4)}
                       onChange={(e) => update(i, { scenario: { ...sides[i].scenario,
                         entryFee: (Number(e.target.value) || 0) / 100 } })} /></label>
            </div>
            <p className="tool-note">費率來源:{sides[i].source}</p>
          </fieldset>
        ))}
      </div>

      <dl className="cards">
        <Stat label="總投入" value={formatMoney(r.a.invested)} />
        <Stat label="方案 A 期末" value={formatMoney(r.a.finalValue)} />
        <Stat label="方案 B 期末" value={formatMoney(r.b.finalValue)} />
        <Stat label="終值差距(B − A)" value={formatMoney(r.finalGap)} />
        <Stat label="直接費用差距" value={formatMoney(r.directFeeGap)} />
        <Stat label="含複利的機會成本" value={formatMoney(r.opportunityCost)} />
      </dl>
      <p className="tool-note">
        直接費用 = 期間內實際被扣走的年費與投入費用;終值差距還包含「那些錢原本會繼續複利」的部分,
        兩者相減就是複利機會成本。
      </p>

      <div className="table-wrap">
        <table>
          <caption>每五年的資產</caption>
          <thead><tr><th>年</th><th>方案 A</th><th>方案 B</th><th>差距</th></tr></thead>
          <tbody>{steps.map((y) => (
            <tr key={y}><td>第 {y} 年</td><td>{formatMoney(r.a.path[y] ?? null)}</td>
              <td>{formatMoney(r.b.path[y] ?? null)}</td>
              <td>{formatMoney((r.b.path[y] ?? 0) - (r.a.path[y] ?? 0))}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="table-wrap">
        <table>
          <caption>費率敏感度(其他假設相同)</caption>
          <thead><tr><th>年度總費用率</th><th>期末資產</th><th>相對 0.03%</th></tr></thead>
          <tbody>{table.map((t) => (
            <tr key={t.fee}><td>{formatPercent(t.fee, 2).replace('+', '')}</td><td>{formatMoney(t.finalValue)}</td>
              <td>{formatPercent(t.finalValue / table[0]!.finalValue - 1)}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <details className="tool-note">
        <summary>計算方式與限制</summary>
        <ul>
          <li>每月資產先乘上 (1 + 毛報酬)^(1/12),再扣 1 − (1 − 年費率)^(1/12);一年下來剛好扣掉年費率。</li>
          <li>初始本金於第 1 個月初投入,每月追加自第 2 個月初起;投入費用只在投入當下扣一次。</li>
          <li>年度總費用率取自投信投顧公會公布的最近年度數字,未來可能變動;帶入後仍可手動修改。</li>
          <li>真實 ETF 的歷史報酬已扣除內扣費用,本工具不拿歷史報酬再扣一次。</li>
        </ul>
      </details>
    </ToolPage>
  )
}
