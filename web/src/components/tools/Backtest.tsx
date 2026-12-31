/** 多 ETF 投資組合回測(計劃書 BT-01)。計算在 lib/backtest.ts,這裡只負責輸入與呈現。 */
import { useEffect, useMemo, useState } from 'react'
import { loadData, loadDetailCached, loadGlobal, loadGlobalDetail, type GlobalEtfRow } from '../../data/loader'
import {
  CASH, commonMonths, runBacktest, toCsv, withSharpe,
  type BacktestConfig, type BacktestResult, type ContributionRule, type Rebalance,
} from '../../lib/backtest'
import { toAssetData, unknownDividendScale } from '../../lib/backtestData'
import {
  loadSavedBacktests, saveBacktests, type BacktestDraft, type SavedBacktest, type StrategyDraft,
} from '../../lib/backtestStore'
import { formatDate, formatMoney, formatNumber, formatPercent } from '../../lib/format'
import { globalSeries } from '../../lib/fx'
import { isExcluded } from '../../lib/quality'
import type { EtfRow } from '../../types'
import { InlineLoading } from '../LoadingSkeleton'
import { SeriesChart } from '../SeriesChart'
import { ToolPage } from './shared'

const REBALANCE_LABELS: Record<Rebalance, string> = {
  none: '不再平衡', monthly: '每月', quarterly: '每季', semiannual: '每半年', annual: '每年',
}
const CONTRIBUTION_LABELS: Record<ContributionRule, string> = {
  target: '依目標配置投入',
  underweight: '新資金優先補足低配部位',
}

const DEFAULT_DRAFT: BacktestDraft = {
  strategies: [
    { name: '策略 A', allocations: [{ code: '0050', weightPct: 60 }, { code: '00679B', weightPct: 40 }],
      rebalance: 'annual', contribution: 'target' },
    { name: '基準', allocations: [{ code: '0050', weightPct: 100 }],
      rebalance: 'none', contribution: 'target' },
  ],
  initial: 100_000, monthly: 10_000, startMonth: '', endMonth: '',
  dividends: 'reinvest', feeRatePct: 0.1425, minFee: 20, sellTaxPct: 0.1,
}

interface RunOutput {
  results: { name: string; result: BacktestResult }[]
  notes: string[]
}

export function Backtest() {
  const [draft, setDraft] = useState<BacktestDraft>(DEFAULT_DRAFT)
  const [rows, setRows] = useState<EtfRow[]>([])
  const [riskFree, setRiskFree] = useState(0.015)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [output, setOutput] = useState<RunOutput | null>(null)
  const [saved, setSaved] = useState<SavedBacktest[]>(() => loadSavedBacktests())
  const [saveName, setSaveName] = useState('')
  const [globals, setGlobals] = useState<GlobalEtfRow[]>([])

  useEffect(() => { void loadGlobal().then((g) => setGlobals(g?.etfs ?? [])) }, [])
  useEffect(() => {
    void loadData().then((r) => {
      if (!r.ok) return
      setRows(r.rankings.etfs)
      setRiskFree(r.meta.risk_free_rate)
    })
  }, [])
  const byCode = useMemo(() => new Map(rows.map((r) => [r.code, r])), [rows])

  function patch(update: Partial<BacktestDraft>) { setDraft((d) => ({ ...d, ...update })) }
  function patchStrategy(i: number, update: Partial<StrategyDraft>) {
    setDraft((d) => ({ ...d, strategies: d.strategies.map((s, j) => (j === i ? { ...s, ...update } : s)) }))
  }

  async function run() {
    setError(null)
    setOutput(null)
    const configs = draft.strategies.map((s) => toConfig(s, draft))
    const codes = [...new Set(configs.flatMap((c) => c.allocations.map((a) => a.code)))]
      .filter((c) => c !== CASH)
    const excluded = codes.filter((c) => byCode.get(c) && isExcluded(byCode.get(c)!))
    if (excluded.length > 0) {
      setError(`${excluded.join('、')} 的價格資料疑似有誤(品質狀態「待確認」),不可用於回測。`)
      return
    }
    // 全球 ETF 以「市場:代號」識別,換算成新台幣後參與回測;只有含息還原價,
    // 所以僅支援配息再投入。
    const globalCodes = codes.filter((c) => c.includes(':'))
    const localCodes = codes.filter((c) => !c.includes(':'))
    if (globalCodes.length > 0 && draft.dividends === 'cash') {
      setError('全球 ETF 只有含息還原價,僅支援「配息再投入」模式。')
      return
    }
    setRunning(true)
    const details = await Promise.all(localCodes.map((c) => loadDetailCached(c)))
    const globalDetails = await Promise.all(globalCodes.map((c) => loadGlobalDetail(c)))
    setRunning(false)
    const failed = [
      ...details.map((d, i) => (d.ok ? null : localCodes[i])),
      ...globalDetails.map((d, i) => (d ? null : globalCodes[i])),
    ].filter(Boolean)
    if (failed.length > 0) { setError(`找不到 ${failed.join('、')} 的資料。`); return }
    const ok = details.flatMap((d) => (d.ok ? [d.detail] : []))
    const data = [...ok.map(toAssetData), ...globalDetails.map((d, i) => {
      const { twd } = globalSeries(d!)
      return { code: globalCodes[i]!, dividends: [],
        prices: twd.map((p) => ({ date: p.date, close: p.value, adj: p.value })) }
    })]
    // 兩組策略用同一段期間:取所有標的的共同區間。
    const window = commonMonths(data, draft.startMonth || null, draft.endMonth || null)
    if (!window.ok) { setError(window.error); return }
    const startMonth = window.months[0]!
    const endMonth = window.months.at(-1)!
    const results: RunOutput['results'] = []
    for (const [i, config] of configs.entries()) {
      const outcome = runBacktest({ ...config, startMonth, endMonth }, data)
      if (!outcome.ok) { setError(`${draft.strategies[i]!.name}:${outcome.error}`); return }
      results.push({ name: draft.strategies[i]!.name, result: withSharpe(outcome.result, riskFree) })
    }
    const notes: string[] = []
    for (const d of ok) {
      const unknown = unknownDividendScale(d)
      if (draft.dividends === 'cash' && unknown > 0) {
        notes.push(`${d.code} 有 ${unknown} 筆配息的分割尺度無法確認,保留現金模式下的配息金額可能不準。`)
      }
      if (d.quality?.status === 'warning') {
        notes.push(`${d.code} 有資料提醒(見個股頁「資料來源與品質」)。`)
      }
    }
    setOutput({ results, notes })
  }

  function save() {
    const name = saveName.trim() || draft.strategies.map((s) => s.name).join(' vs ')
    const next = [{ id: `${Date.now()}`, name, savedAt: new Date().toISOString().slice(0, 10), draft },
      ...saved.filter((s) => s.name !== name)].slice(0, 20)
    if (saveBacktests(next)) { setSaved(next); setSaveName('') }
    else setError('無法儲存設定(瀏覽器可能停用了本機儲存)。')
  }

  const totals = draft.strategies.map((s) => s.allocations.reduce((sum, a) => sum + a.weightPct, 0))

  return (
    <ToolPage title="投資組合回測">
      <p className="tool-mode">
        實據模式:採用各 ETF 的真實歷史月底收盤。過去的結果不保證未來,
        結果是「如果當時這樣做會怎樣」,不是預測。
      </p>

      <datalist id="backtest-codes">
        {rows.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
        {globals.map((g) => <option key={g.id} value={g.id}>{g.name}(新台幣計價)</option>)}
        <option value={CASH}>現金(不計息)</option>
      </datalist>

      <div className="backtest-strategies">
        {draft.strategies.map((s, i) => (
          <fieldset key={i} className="backtest-strategy">
            <legend>
              <input aria-label={`策略 ${i + 1} 名稱`} value={s.name}
                     onChange={(e) => patchStrategy(i, { name: e.target.value })} />
            </legend>
            <table className="backtest-alloc">
              <thead><tr><th>標的</th><th>配置(%)</th><th><span className="sr-only">移除</span></th></tr></thead>
              <tbody>
                {s.allocations.map((a, j) => (
                  <tr key={j}>
                    <td>
                      <input list="backtest-codes" aria-label={`${s.name} 第 ${j + 1} 檔代號`}
                             value={a.code}
                             onChange={(e) => patchStrategy(i, { allocations: s.allocations.map(
                               (x, k) => (k === j ? { ...x, code: e.target.value.toUpperCase().trim() } : x)) })} />
                      <small>{a.code === CASH ? '現金'
                        : byCode.get(a.code)?.name ?? globals.find((g) => g.id === a.code)?.name ?? ''}</small>
                    </td>
                    <td>
                      <input type="number" min={0} max={100} step={5}
                             aria-label={`${s.name} 第 ${j + 1} 檔配置`} value={a.weightPct}
                             onChange={(e) => patchStrategy(i, { allocations: s.allocations.map(
                               (x, k) => (k === j ? { ...x, weightPct: Number(e.target.value) || 0 } : x)) })} />
                    </td>
                    <td>
                      <button type="button" aria-label={`移除 ${a.code || '這一列'}`}
                              disabled={s.allocations.length <= 1}
                              onClick={() => patchStrategy(i, {
                                allocations: s.allocations.filter((_, k) => k !== j) })}>×</button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <button type="button" disabled={s.allocations.length >= 10}
                            onClick={() => patchStrategy(i, {
                              allocations: [...s.allocations, { code: '', weightPct: 0 }] })}>
                      + 加入標的
                    </button>
                  </td>
                  <td className={Math.abs(totals[i]! - 100) > 1e-9 ? 'is-warn' : undefined}>
                    合計 {formatNumber(totals[i]!, 1)}%
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
            <div className="tool-form">
              <label>再平衡
                <select value={s.rebalance}
                        onChange={(e) => patchStrategy(i, { rebalance: e.target.value as Rebalance })}>
                  {Object.entries(REBALANCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label>投入規則
                <select value={s.contribution}
                        onChange={(e) => patchStrategy(i, { contribution: e.target.value as ContributionRule })}>
                  {Object.entries(CONTRIBUTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
            </div>
            {draft.strategies.length > 1 && (
              <button type="button" className="text-button"
                      onClick={() => patch({ strategies: draft.strategies.filter((_, k) => k !== i) })}>
                移除這組策略
              </button>
            )}
          </fieldset>
        ))}
        {draft.strategies.length < 2 && (
          <button type="button" onClick={() => patch({ strategies: [...draft.strategies,
            { name: '策略 B', allocations: [{ code: '0050', weightPct: 100 }],
              rebalance: 'none', contribution: 'target' }] })}>
            + 加入比較策略
          </button>
        )}
      </div>

      <fieldset className="tool-form">
        <legend>共同設定(兩組策略使用相同的現金流、期間與費用)</legend>
        <label>初始本金
          <input type="number" min={0} step={10000} value={draft.initial}
                 onChange={(e) => patch({ initial: Number(e.target.value) || 0 })} /></label>
        <label>每月投入(自第二個月起)
          <input type="number" min={0} step={1000} value={draft.monthly}
                 onChange={(e) => patch({ monthly: Number(e.target.value) || 0 })} /></label>
        <label>起始月份
          <input type="month" value={draft.startMonth}
                 onChange={(e) => patch({ startMonth: e.target.value })} /></label>
        <label>結束月份
          <input type="month" value={draft.endMonth}
                 onChange={(e) => patch({ endMonth: e.target.value })} /></label>
        <label>配息
          <select value={draft.dividends}
                  onChange={(e) => patch({ dividends: e.target.value as BacktestDraft['dividends'] })}>
            <option value="reinvest">再投入(含息還原價)</option>
            <option value="cash">保留現金</option>
          </select></label>
        <label>手續費率(%)
          <input type="number" min={0} step={0.01} value={draft.feeRatePct}
                 onChange={(e) => patch({ feeRatePct: Number(e.target.value) || 0 })} /></label>
        <label>最低手續費(元)
          <input type="number" min={0} step={1} value={draft.minFee}
                 onChange={(e) => patch({ minFee: Number(e.target.value) || 0 })} /></label>
        <label>賣出交易稅(%)
          <input type="number" min={0} step={0.05} value={draft.sellTaxPct}
                 onChange={(e) => patch({ sellTaxPct: Number(e.target.value) || 0 })} /></label>
      </fieldset>

      <div className="backtest-actions">
        <button type="button" className="primary-button" onClick={() => void run()} disabled={running}>
          {running ? '載入資料中…' : '開始回測'}
        </button>
        <label className="backtest-save">設定名稱
          <input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="例如:六四股債" />
        </label>
        <button type="button" onClick={save}>儲存設定</button>
        {saved.length > 0 && (
          <label>載入已存設定
            <select value="" onChange={(e) => {
              const item = saved.find((s) => s.id === e.target.value)
              if (item) { setDraft(item.draft); setOutput(null) }
            }}>
              <option value="">選擇…</option>
              {saved.map((s) => <option key={s.id} value={s.id}>{s.name}({s.savedAt})</option>)}
            </select>
          </label>
        )}
      </div>

      {error && <p role="alert" className="error">{error}</p>}
      {running && <InlineLoading />}
      {output && <BacktestResults output={output} dividends={draft.dividends} />}

      <details className="tool-note">
        <summary>計算方式與限制</summary>
        <ul>
          <li>月度回測:每月最後一個交易日收盤估值與成交;第一個月投入初始本金,之後每月投入固定金額。</li>
          <li>每月順序:配息入帳(保留現金模式)→ 外部投入 → 交易。再平衡月份先賣後買,把全部資產調回目標;其他月份只把新資金依投入規則買入。</li>
          <li>再投入模式以含息還原價計價,配息於除息日即再投入、不計手續費;持有的是「還原單位」而非實際股數。保留現金模式以分割還原的收盤價計價,配息依除息日記入現金,不自動買回。</li>
          <li>只計交易手續費與賣出交易稅;ETF 內扣的管理費已反映在價格中,不另外扣除。允許零股(小數單位)。現金部位不計息。</li>
          <li>回測期間是所有標的的共同資料區間;不以指數或其他 ETF 回填尚未成立的標的。整月缺價時拒絕回測。</li>
          <li>TWR(時間加權報酬)排除外部投入的影響;最大回撤、波動與夏普值都以 TWR 計算。XIRR 以實際投入日期計算。</li>
          <li>品質狀態為「待確認」的 ETF 不可選用。</li>
          <li>全球 ETF(例如 US:VT)以資料商含息還原價 × 當日或之前最近一筆臺銀匯率換算成新台幣,僅支援配息再投入;未計海外股息預扣稅與換匯成本。</li>
        </ul>
      </details>
    </ToolPage>
  )
}

function toConfig(s: StrategyDraft, d: BacktestDraft): BacktestConfig {
  return {
    allocations: s.allocations.filter((a) => a.code).map((a) => ({ code: a.code, weight: a.weightPct / 100 })),
    initial: d.initial, monthly: d.monthly,
    startMonth: d.startMonth || null, endMonth: d.endMonth || null,
    rebalance: s.rebalance, contribution: s.contribution, dividends: d.dividends,
    feeRate: d.feeRatePct / 100, minFee: d.minFee, sellTaxRate: d.sellTaxPct / 100,
  }
}

function BacktestResults({ output, dividends }: { output: RunOutput; dividends: BacktestDraft['dividends'] }) {
  const { results } = output
  const first = results[0]!.result
  const metrics: [string, (r: BacktestResult) => string][] = [
    ['期末總資產', (r) => formatMoney(r.finalValue)],
    ['累積投入本金', (r) => formatMoney(r.invested)],
    ['淨獲利', (r) => formatMoney(r.netGain)],
    ['累積報酬(TWR)', (r) => formatPercent(r.twrTotal)],
    ['年化報酬(TWR)', (r) => (r.twrCagr === null ? '未滿一年不年化' : formatPercent(r.twrCagr))],
    ['XIRR', (r) => formatPercent(r.xirr)],
    ['最大回撤', (r) => formatPercent(r.maxDrawdown)],
    ['年化波動(月資料)', (r) => formatPercent(r.volatility)],
    ['夏普值', (r) => formatNumber(r.sharpe, 2)],
    ['手續費合計', (r) => formatMoney(r.fees)],
    ['交易稅合計', (r) => formatMoney(r.taxes)],
    ...(dividends === 'cash'
      ? [['領取配息', (r: BacktestResult) => formatMoney(r.dividendsReceived)] as [string, (r: BacktestResult) => string]]
      : []),
    ['期末現金', (r) => formatMoney(r.finalCash)],
  ]
  const assetRows = first.points.map((p, i) => {
    const row: Record<string, number | string> = { date: p.date, invested: p.invested }
    results.forEach((x, k) => { row[`v${k}`] = x.result.points[i]!.value })
    return row as { date: string } & Record<string, number | string>
  })
  const twrRows = first.points.map((p, i) => {
    const row: Record<string, number | string> = { date: p.date }
    results.forEach((x, k) => {
      row[`t${k}`] = x.result.points[i]!.twrIndex * 100
      row[`d${k}`] = x.result.points[i]!.drawdown
    })
    return row as { date: string } & Record<string, number | string>
  })

  function download(name: string, csv: string) {
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="backtest-results" aria-label="回測結果">
      <p className="tool-note">
        回測期間 {formatDate(first.startDate)} – {formatDate(first.endDate)},共 {first.months} 個月;
        每月以月底收盤成交。兩組策略使用相同的現金流與期間。
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>指標</th>{results.map((r) => <th key={r.name}>{r.name}</th>)}</tr>
          </thead>
          <tbody>
            {metrics.map(([label, fn]) => (
              <tr key={label}><td>{label}</td>{results.map((r) => <td key={r.name}>{fn(r.result)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>資產與投入本金</h3>
      <SeriesChart rows={assetRows}
                   lines={[...results.map((r, k) => ({ key: `v${k}`, label: `${r.name} 總資產` })),
                     { key: 'invested', label: '累積投入本金' }]}
                   formatValue={(v) => formatMoney(v)}
                   label="各策略的總資產與累積投入本金走勢" />

      <h3>標準化績效(TWR,起點 100)</h3>
      <SeriesChart rows={twrRows}
                   lines={results.map((r, k) => ({ key: `t${k}`, label: r.name }))}
                   formatValue={(v) => formatNumber(v, 0)}
                   label="排除外部投入影響的標準化績效" />

      <h3>回撤</h3>
      <SeriesChart rows={twrRows} zeroLine
                   lines={results.map((r, k) => ({ key: `d${k}`, label: r.name }))}
                   formatValue={(v) => formatPercent(v, 0)}
                   label="相對前高的回撤" />

      {output.notes.length > 0 && (
        <ul className="tool-note">{output.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      )}

      {results.map(({ name, result }) => (
        <details key={name} className="backtest-detail">
          <summary>{name}:每月配置與交易明細({result.trades.length} 筆交易)</summary>
          <div className="backtest-actions">
            <button type="button" onClick={() => download(`${name}-每月資產.csv`, monthlyCsv(result))}>
              匯出每月資產 CSV
            </button>
            <button type="button" onClick={() => download(`${name}-交易明細.csv`, tradesCsv(result))}>
              匯出交易明細 CSV
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>日期</th><th>標的</th><th>買賣</th><th>金額</th><th>單位</th>
                <th>成交價</th><th>手續費</th><th>交易稅</th><th>原因</th></tr></thead>
              <tbody>
                {result.trades.slice(-120).map((t, i) => (
                  <tr key={i}>
                    <td>{formatDate(t.date)}</td><td>{t.code}</td>
                    <td>{t.side === 'buy' ? '買進' : '賣出'}</td>
                    <td>{formatMoney(t.amount)}</td><td>{formatNumber(t.units, 3)}</td>
                    <td>{formatNumber(t.price, 2)}</td><td>{formatMoney(t.fee)}</td>
                    <td>{formatMoney(t.tax)}</td>
                    <td>{{ initial: '初始投入', contribution: '定期投入', rebalance: '再平衡' }[t.reason]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.trades.length > 120 && <p className="tool-note">畫面只列最近 120 筆;完整明細請匯出 CSV。</p>}
        </details>
      ))}
    </section>
  )
}

function monthlyCsv(r: BacktestResult): string {
  const codes = Object.keys(r.points[0]!.weights)
  return toCsv([
    ['日期', '總資產', '累積投入', '現金', 'TWR 指數', '回撤', ...codes.map((c) => `${c} 權重`)],
    ...r.points.map((p) => [p.date, round(p.value), round(p.invested), round(p.cash),
      round(p.twrIndex, 6), round(p.drawdown, 6), ...codes.map((c) => round(p.weights[c] ?? 0, 6))]),
  ])
}

function tradesCsv(r: BacktestResult): string {
  return toCsv([
    ['日期', '標的', '買賣', '金額', '單位', '成交價', '手續費', '交易稅', '原因'],
    ...r.trades.map((t) => [t.date, t.code, t.side, round(t.amount), round(t.units, 6),
      round(t.price, 4), round(t.fee), round(t.tax), t.reason]),
  ])
}

function round(v: number, digits = 2): number {
  const f = 10 ** digits
  return Math.round(v * f) / f
}
