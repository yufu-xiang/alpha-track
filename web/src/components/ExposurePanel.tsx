/** 我的組合 → 穿透式分析(計劃書 EXP-01)。計算在 lib/exposure.ts 與 lib/overlap.ts。 */
import { useEffect, useMemo, useState } from 'react'
import { loadDetailCached } from '../data/loader'
import { concentrated, lookThrough, type ExposureEtf } from '../lib/exposure'
import { formatPercent } from '../lib/format'
import { overlap } from '../lib/overlap'
import type { EtfRow, Holdings } from '../types'

const pct = (v: number) => formatPercent(v).replace('+', '')

export function ExposurePanel({ current, targets, rows }: {
  /** 目前持倉的市值比重 */
  current: Record<string, number>
  targets: Record<string, number>
  rows: EtfRow[]
}) {
  const hasTargets = Object.keys(targets).length > 0
  const [basis, setBasis] = useState<'current' | 'target'>('current')
  const [threshold, setThreshold] = useState(10)
  const weights = basis === 'target' && hasTargets ? targets : current
  const codes = useMemo(() => Object.keys(weights).filter((c) => weights[c]! > 0).sort(), [weights])
  const [holdings, setHoldings] = useState<Map<string, Holdings | null> | null>(null)
  const info = useMemo(() => new Map(rows.map((r) => [r.code, r])), [rows])

  const codesKey = codes.join(',')
  useEffect(() => {
    let cancelled = false
    const list = codesKey ? codesKey.split(',') : []
    setHoldings(null)
    void Promise.all(list.map((c) => loadDetailCached(c))).then((results) => {
      if (cancelled) return
      setHoldings(new Map(results.map((r, i) => [list[i]!, r.ok ? r.detail.holdings : null])))
    })
    return () => { cancelled = true }
  }, [codesKey])

  const etfs: ExposureEtf[] = useMemo(() => codes.map((code) => ({
    code, name: info.get(code)?.name ?? code, weight: weights[code]!,
    holdings: holdings?.get(code) ?? null,
    region: info.get(code)?.region ?? null, category: info.get(code)?.category ?? null,
  })), [codes, info, weights, holdings])
  const result = useMemo(() => (holdings ? lookThrough(etfs) : null), [etfs, holdings])
  const flagged = result ? concentrated(result, threshold / 100) : []

  const pairs = useMemo(() => {
    const out: { a: string; b: string; weight: number | null }[] = []
    for (let i = 0; i < etfs.length; i += 1) {
      for (let j = i + 1; j < etfs.length; j += 1) {
        const ha = etfs[i]!.holdings
        const hb = etfs[j]!.holdings
        if (ha && hb) out.push({ a: etfs[i]!.code, b: etfs[j]!.code, weight: overlap(ha, hb).weight })
      }
    }
    return out
  }, [etfs])

  return (
    <section className="content-panel" aria-labelledby="exposure-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">LOOK-THROUGH</p><h2 id="exposure-heading">穿透式分析</h2></div>
        <span>依成分股合併計算實際曝險</span>
      </div>
      <div className="chart__ranges" role="toolbar" aria-label="分析依據">
        <button type="button" aria-pressed={basis === 'current'} onClick={() => setBasis('current')}>目前持倉</button>
        <button type="button" aria-pressed={basis === 'target'} disabled={!hasTargets}
                onClick={() => setBasis('target')}>目標配置</button>
      </div>

      {!result ? <p className="chart-empty">載入成分股中…</p> : (
        <>
          <dl className="cards">
            <div className="card"><dt>成分股可辨識的比重</dt><dd>{pct(result.known)}</dd></div>
            <div className="card"><dt>未知(未揭露或無成分股資料)</dt><dd>{pct(result.unknown)}</dd></div>
            <div className="card"><dt>合併後持股數</dt><dd>{result.securities.length}</dd></div>
          </dl>
          <p className="detail__caveat">
            成分股來自投信投顧公會月報,每檔只有<strong>前十大</strong>;前十大以外與沒有成分股資料的部分
            一律列為未知,不按比例分配到其他持股。
            {result.noHoldings.length > 0
              && ` 沒有成分股資料:${result.noHoldings.map((n) => `${n.code}(${pct(n.weight)})`).join('、')}(債券、期貨等無法穿透)。`}
          </p>

          <h3>合併後的前十大持股</h3>
          {result.securities.length === 0 ? <p className="chart-empty">沒有可穿透的成分股資料。</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>證券</th><th>占整個組合</th><th>來自</th></tr></thead>
                <tbody>
                  {result.securities.slice(0, 10).map((s) => (
                    <tr key={s.code} className={s.weight > threshold / 100 ? 'is-current' : undefined}>
                      <td>{s.code} {s.name}</td><td>{pct(s.weight)}</td>
                      <td>{Object.entries(s.via).map(([c, w]) => `${c} ${pct(w)}`).join('、')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="tool-form">
            <label>單一持股提示門檻(%,可自行調整)
              <input type="number" min={1} max={100} step={1} value={threshold}
                     onChange={(e) => setThreshold(Number(e.target.value) || 10)} />
            </label>
          </div>
          <p className="tool-note" role="status">
            {flagged.length === 0
              ? `沒有單一持股超過 ${threshold}%(以可辨識的前十大成分股計)。`
              : `${flagged.map((s) => `${s.name}(${pct(s.weight)})`).join('、')} 超過你設定的 ${threshold}% 門檻。`}
          </p>

          <div className="detail-grid">
            <Breakdown title="地區(ETF 層級)" items={result.byRegion} />
            <Breakdown title="資產類型/分類(ETF 層級)" items={result.byCategory} />
          </div>
          <p className="detail__caveat">
            成分股資料沒有國家與產業欄位,地區與分類以各 ETF 的分類呈現,不是成分股層級的真實曝險。
            幣別曝險資訊不足,不做匯率風險結論。
          </p>

          {pairs.length > 0 && (
            <>
              <h3>ETF 之間的前十大重疊</h3>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>組合</th><th>重疊(共同成分股的較小權重合計)</th></tr></thead>
                  <tbody>{pairs.map((p) => (
                    <tr key={`${p.a}-${p.b}`}><td>{p.a} × {p.b}</td>
                      <td>{p.weight === null ? '—' : pct(p.weight)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </>
          )}
          <p className="tool-note">
            成分股資料月份:{Object.entries(result.asOf).map(([c, m]) =>
              `${c} ${m ? `${m.slice(0, 4)}/${m.slice(4)}` : '無'}`).join('、')}
          </p>
        </>
      )}
    </section>
  )
}

function Breakdown({ title, items }: { title: string; items: { label: string; weight: number }[] }) {
  return (
    <div className="table-wrap">
      <table>
        <caption>{title}</caption>
        <tbody>{items.map((i) => <tr key={i.label}><td>{i.label}</td><td>{pct(i.weight)}</td></tr>)}</tbody>
      </table>
    </div>
  )
}
