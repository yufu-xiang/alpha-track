/**
 * 外幣標的在「我的組合」中的換算(計劃書 GLOBAL-01)。
 *
 * 交易紀錄保留原幣價格與成交匯率(Transaction.currency / fxRate),
 * 進入任何計算之前在這裡統一換算成新台幣 —— 持股、損益、XIRR、績效等既有函式
 * 因此完全不用改,也不會有一部分用原幣、一部分用台幣的混算。
 *
 * - 交易:價格、手續費、交易稅 × 成交匯率。缺成交匯率的外幣交易無法換算,
 *   回報為待估值,不當成 0、也不拿最新匯率回填。
 * - 現值:最新原幣收盤 × 最新匯率(臺灣銀行即期中價)。
 */
import type { GlobalData } from '../data/loader'
import type { Transaction } from './portfolio'

/** 全球 ETF 以「市場:代號」識別,台股代號不含冒號。 */
export function isForeignCode(code: string): boolean {
  return code.includes(':')
}

export function toBaseCurrency(txs: Transaction[]):
  { transactions: Transaction[]; unconverted: Transaction[] } {
  const transactions: Transaction[] = []
  const unconverted: Transaction[] = []
  for (const tx of txs) {
    if (!isForeignCode(tx.code)) { transactions.push(tx); continue }
    // 分割的 price 是倍率,沒有幣別。
    if (tx.type === 'split') { transactions.push(tx); continue }
    if (!(typeof tx.fxRate === 'number' && tx.fxRate > 0)) { unconverted.push(tx); continue }
    const fx = tx.fxRate
    transactions.push({ ...tx, price: tx.price * fx, fee: tx.fee * fx, tax: tx.tax * fx })
  }
  return { transactions, unconverted }
}

/** 全球 ETF 目前的新台幣價格:最新原幣收盤 × 最新匯率。缺匯率的不列入(待估值)。 */
export function globalPrices(data: GlobalData | null): Map<string, number> {
  const out = new Map<string, number>()
  for (const etf of data?.etfs ?? []) {
    const fx = data?.fx_last?.[etf.currency]?.rate
    if (fx && fx > 0) out.set(etf.id, etf.close * fx)
  }
  return out
}
