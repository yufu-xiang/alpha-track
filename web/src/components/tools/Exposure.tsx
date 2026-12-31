/** 資產配置曝險試算:輸入任意配置(含現金),算股票、債券、商品與現金的市場曝險。 */
import { useEffect, useMemo, useState } from 'react'
import { loadData, loadGlobal, type GlobalEtfRow } from '../../data/loader'
import { formatNumber } from '../../lib/format'
import { marketExposure, type ExposureAsset } from '../../lib/marketExposure'
import { globalPrices, toBaseCurrency } from '../../lib/multiCurrency'
import { analyzePositions } from '../../lib/portfolio'
import { ledgerCash } from '../../lib/performance'
import { loadPortfolio } from '../../lib/portfolioStore'
import type { EtfRow } from '../../types'
import { MarketExposureView } from '../MarketExposureView'
import { ToolPage } from './shared'

interface Row { code: string; weightPct: number }

export function Exposure() {
  const [rows, setRows] = useState<Row[]>([{ code: '0050', weightPct: 50 }, { code: '現金', weightPct: 50 }])
  const [etfs, setEtfs] = useState<EtfRow[]>([])
  const [globals, setGlobals] = useState<GlobalEtfRow[]>([])
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    void loadData().then((r) => { if (r.ok) setEtfs(r.rankings.etfs) })
    void loadGlobal().then((g) => setGlobals(g?.etfs ?? []))
  }, [])
  const info = useMemo(() => {
    const m = new Map<string, ExposureAsset>()
    for (const e of etfs) m.set(e.code, { code: e.code, name: e.name, category: e.category, region: e.region,
      isLeveraged: e.is_leveraged, isInverse: e.is_inverse })
    for (const g of globals) m.set(g.id, { code: g.id, name: g.name, category: g.category, region: g.region,
      isLeveraged: false, isInverse: false })
    return m
  }, [etfs, globals])

  const items = rows.filter((r) => r.code && r.weightPct > 0).map((r) => {
    const cash = r.code === '現金' || r.code === 'CASH'
    const asset = cash ? { code: 'CASH', name: '現金', category: null, region: null, isLeveraged: false, isInverse: false }
      : info.get(r.code)
    return asset ? { ...asset, weight: r.weightPct / 100 } : null
  })
  const unknown = rows.filter((r, i) => r.code && r.weightPct > 0 && items[i] === null).map((r) => r.code)
  const valid = items.filter((x): x is NonNullable<typeof x> => x !== null)
  const total = rows.reduce((s, r) => s + (r.weightPct > 0 ? r.weightPct : 0), 0)
  const summary = valid.length > 0 && unknown.length === 0 ? marketExposure(valid) : null

  async function fromPortfolio() {
    const data = loadPortfolio()
    const g = await loadGlobal()
    const prices = new Map([...etfs.map((e) => [e.code, e.close] as [string, number]), ...globalPrices(g)])
    const { transactions } = toBaseCurrency(data.transactions)
    const pos = analyzePositions(transactions, prices).filter((p) => p.marketValue !== null && p.marketValue > 0)
    const cash = Math.max(0, ledgerCash(transactions))
    const total = pos.reduce((s, p) => s + p.marketValue!, 0) + cash
    if (total <= 0) { setNote('「我的組合」目前沒有可估值的持倉或現金。'); return }
    setRows([...pos.map((p) => ({ code: p.code, weightPct: +((p.marketValue! / total) * 100).toFixed(2) })),
      ...(cash > 0 ? [{ code: '現金', weightPct: +((cash / total) * 100).toFixed(2) }] : [])])
    setNote(cash > 0 ? '已依目前市值與帳上現金帶入。' : '已依目前市值帶入;帳本沒有記錄現金(可自行加一列「現金」)。')
  }

  return (
    <ToolPage title="資產配置曝險">
      <p className="tool-mode">
        輸入各項資產的比重(可含現金),計算股票市場曝險,並拆成台股、海外、債券、商品與現金。
      </p>
      <datalist id="exposure-codes">
        <option value="現金">現金</option>
        {etfs.map((e) => <option key={e.code} value={e.code}>{e.name}</option>)}
        {globals.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </datalist>
      <table className="backtest-alloc">
        <thead><tr><th>標的(代號或「現金」)</th><th>比重(%)</th><th><span className="sr-only">移除</span></th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i}>
            <td><input list="exposure-codes" aria-label={`第 ${i + 1} 項標的`} value={r.code}
                       onChange={(e) => {
                         const v = e.target.value.trim().toUpperCase()
                         setRows((l) => l.map((x, j) => (j === i ? { ...x, code: v === 'CASH' ? '現金' : v } : x)))
                       }} />
              <small>{r.code === '現金' ? '現金' : info.get(r.code)?.name ?? ''}</small></td>
            <td><input type="number" min={0} step={5} aria-label={`第 ${i + 1} 項比重`} value={r.weightPct}
                       onChange={(e) => setRows((l) => l.map((x, j) => (j === i ? { ...x, weightPct: Number(e.target.value) || 0 } : x)))} /></td>
            <td><button type="button" aria-label={`移除第 ${i + 1} 項`} disabled={rows.length <= 1}
                        onClick={() => setRows((l) => l.filter((_, j) => j !== i))}>×</button></td>
          </tr>
        ))}</tbody>
        <tfoot><tr>
          <td><button type="button" onClick={() => setRows((l) => [...l, { code: '', weightPct: 0 }])}>+ 加入一項</button></td>
          <td className={Math.abs(total - 100) > 1e-9 ? 'is-warn' : undefined}>合計 {formatNumber(total, 1)}%</td><td />
        </tr></tfoot>
      </table>
      <div className="backtest-actions">
        <button type="button" onClick={() => void fromPortfolio()}>帶入我的組合</button>
      </div>
      {note && <p className="tool-note" role="status">{note}</p>}
      {Math.abs(total - 100) > 1e-9 && total > 0 && (
        <p className="detail__caveat">比重合計 {formatNumber(total, 1)}%,計算時依合計換算成 100%。</p>
      )}
      {unknown.length > 0 && <p role="alert" className="error">找不到 {unknown.join('、')}。</p>}
      {summary && <MarketExposureView summary={summary} />}
    </ToolPage>
  )
}
