/** 我的組合 → 市場曝險。依目前市值、帳上現金與(選填)帳外現金計算。 */
import { useMemo, useState } from 'react'
import { marketExposure, type ExposureAsset } from '../lib/marketExposure'
import { formatMoney } from '../lib/format'
import { MarketExposureView } from './MarketExposureView'

export function MarketExposurePanel({ holdings, info, ledgerCash }: {
  holdings: { code: string; marketValue: number | null }[]
  info: Map<string, ExposureAsset>
  /** 交易紀錄中的現金餘額(有記錄存入/提領時) */
  ledgerCash: number
}) {
  const [extraCash, setExtraCash] = useState(0)
  const summary = useMemo(() => {
    const items = holdings.flatMap((h) => {
      const a = info.get(h.code)
      return a && h.marketValue !== null && h.marketValue > 0 ? [{ ...a, weight: h.marketValue }] : []
    })
    const cash = Math.max(0, ledgerCash) + Math.max(0, extraCash)
    if (cash > 0) items.push({ code: 'CASH', name: '現金', category: null, region: null,
      isLeveraged: false, isInverse: false, weight: cash })
    return items.length > 0 ? marketExposure(items) : null
  }, [holdings, info, ledgerCash, extraCash])
  const missing = holdings.filter((h) => !info.get(h.code) || h.marketValue === null).map((h) => h.code)

  return (
    <section className="content-panel" aria-labelledby="market-exposure-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">MARKET EXPOSURE</p><h2 id="market-exposure-heading">市場曝險</h2></div>
        <span>依目前市值計算</span>
      </div>
      <div className="tool-form">
        <label>帳外現金(選填,例如銀行存款)
          <input type="number" min={0} step={10000} value={extraCash}
                 onChange={(e) => setExtraCash(Math.max(0, Number(e.target.value) || 0))} />
        </label>
      </div>
      <p className="tool-note">
        帳上現金 {formatMoney(Math.max(0, ledgerCash))}(來自交易紀錄的存入、賣出與配息)。
        帳外現金只用於這裡的試算,不會寫進交易紀錄。
      </p>
      {missing.length > 0 && <p className="detail__caveat">以下標的缺少現價或分類資料,未計入曝險:{missing.join('、')}。</p>}
      {summary ? <MarketExposureView summary={summary} /> : <p className="chart-empty">沒有可估值的持倉。</p>}
    </section>
  )
}
