/** 個股頁資料 → 回測引擎的輸入。 */
import type { EtfDetail } from '../types'
import { toDated } from './analytics'
import type { AssetData } from './backtest'

export function toAssetData(detail: EtfDetail): AssetData {
  const close = toDated(detail.series, 'close')
  const adj = toDated(detail.series, 'adj')
  return {
    code: detail.code,
    prices: close.map((p, i) => ({ date: p.date, close: p.value, adj: adj[i]!.value })),
    // amount_adj 與 close 同尺度;尺度不確定(scale_known=false)的筆數由 UI 揭露。
    dividends: detail.dividends.map((d) => ({ exDate: d.ex_date, amount: d.amount_adj })),
  }
}

export function unknownDividendScale(detail: EtfDetail): number {
  return detail.dividends.filter((d) => !d.scale_known).length
}
