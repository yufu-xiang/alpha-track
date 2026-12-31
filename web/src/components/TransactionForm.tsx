/**
 * 新增交易。規格 §6.6。
 *
 * 手續費與交易稅**自動試算但可覆寫** —— 券商折扣因人而異、實際扣款可能
 * 有零頭差異,而規格 §6.3 說得很清楚:稅率錯誤會使所有損益系統性偏差。
 * 自動填是省事,可覆寫是誠實。
 */
import { useEffect, useState } from 'react'
import { commission, sellTaxRate, type FeeConfig } from '../lib/fees'
import type { GlobalData } from '../data/loader'
import { isForeignCode } from '../lib/multiCurrency'
import { CASH_CODE, isExternalFlow, type Transaction, type TxType } from '../lib/portfolio'
import type { EtfRow } from '../types'

interface Props {
  fees: FeeConfig
  rows: EtfRow[]
  onAdd: (tx: Transaction) => void
  initialCode?: string
  editingTransaction?: Transaction
  /** 全球 ETF 清單與最新匯率;提供時可記錄外幣標的。 */
  global?: GlobalData | null
}

export function TransactionForm({ fees, rows, onAdd, initialCode, editingTransaction, global }: Props) {
  const [type, setType] = useState<TxType>(editingTransaction?.type ?? 'buy')
  const [code, setCode] = useState(() => editingTransaction?.code ?? initialCode?.toUpperCase() ?? '')
  const [date, setDate] = useState(() => editingTransaction?.date ?? new Date().toISOString().slice(0, 10))
  const [shares, setShares] = useState(() => editingTransaction ? String(editingTransaction.shares) : '')
  const [price, setPrice] = useState(() => editingTransaction ? String(editingTransaction.price) : '')
  const [fee, setFee] = useState(() => editingTransaction ? String(editingTransaction.fee) : '')
  const [tax, setTax] = useState(() => editingTransaction ? String(editingTransaction.tax) : '')
  const [touched, setTouched] = useState({ fee: !!editingTransaction, tax: !!editingTransaction })
  const foreign = isForeignCode(code.toUpperCase().trim())
  const globalRow = global?.etfs.find((g) => g.id === code.toUpperCase().trim())
  const currency = globalRow?.currency ?? editingTransaction?.currency ?? 'USD'
  const [fxRate, setFxRate] = useState(() => editingTransaction?.fxRate
    ? String(editingTransaction.fxRate) : '')
  useEffect(() => {
    if (foreign && fxRate === '' && global?.fx_last[currency]) setFxRate(String(global.fx_last[currency]!.rate))
  }, [foreign, fxRate, global, currency])

  const nShares = Number(shares) || 0
  const nPrice = Number(price) || 0
  const amount = nShares * nPrice
  const row = rows.find((r) => r.code === code.toUpperCase())

  useEffect(() => {
    if (initialCode) setCode(initialCode.toUpperCase())
  }, [initialCode])

  // 使用者手動改過就不再覆蓋 —— 自動試算不該把人打的字吃掉
  useEffect(() => {
    if (touched.fee) return
    // 外幣標的的手續費依各家複委託而異,不套台股的費率,由使用者填寫(原幣)。
    setFee(type === 'dividend' || type === 'split' || isExternalFlow({ type }) || foreign
      ? '0' : String(commission(amount, fees)))
  }, [amount, type, fees, touched.fee, foreign])

  useEffect(() => {
    if (touched.tax) return
    if (type !== 'sell' || !row || foreign) { setTax('0'); return }
    const rate = sellTaxRate({
      category: row.category, isLeveraged: row.is_leveraged,
      isInverse: row.is_inverse, date,
    })
    setTax(String(Math.round(amount * rate)))
  }, [amount, type, row, date, touched.tax])

  // 分割不需要股數,但需要倍率。用同一條規則會讓分割永遠送不出去。
  const cashFlow = isExternalFlow({ type })
  const nFx = Number(fxRate)
  const valid = (cashFlow || code.trim() !== '') && nPrice > 0 && date !== ''
    && (type === 'split' || cashFlow || nShares > 0)
    && (!foreign || type === 'split' || nFx > 0)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!valid) return
    onAdd({
      ...editingTransaction,
      id: editingTransaction?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type, code: cashFlow ? CASH_CODE : code.toUpperCase().trim(), date,
      shares: type === 'split' || cashFlow ? 0 : nShares, price: nPrice,
      fee: Number(fee) || 0, tax: Number(tax) || 0,
      ...(foreign && type !== 'split' ? { currency, fxRate: nFx } : { currency: undefined, fxRate: undefined }),
    })
    if (!editingTransaction) {
      setShares(''); setPrice('')
      setTouched({ fee: false, tax: false })
    }
  }

  return (
    <form className="tx-form" onSubmit={submit}>
      <label>類型
        <select value={type} onChange={(e) => {
          setType(e.target.value as TxType)
          setTouched({ fee: false, tax: false })
        }}>
          <option value="buy">買進</option>
          <option value="sell">賣出</option>
          <option value="dividend">配息</option>
          <option value="split">分割</option>
          <option value="deposit">存入現金(外部投入)</option>
          <option value="withdraw">提領現金</option>
        </select>
      </label>
      {!cashFlow && (
        <label>代號
          <input value={code} onChange={(e) => setCode(e.target.value)}
                 list="etf-codes" placeholder="0050" required />
        </label>
      )}
      <datalist id="etf-codes">
        {rows.slice(0, 400).map((r) => (
          <option key={r.code} value={r.code}>{r.name}</option>
        ))}
        {global?.etfs.map((g) => <option key={g.id} value={g.id}>{g.name}({g.currency})</option>)}
      </datalist>
      <label>日期
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      {/* 分割沒有股數也沒有價格 —— 只有倍率。硬留著那兩格會讓人以為
          要填「分割了幾股」,而那個問題沒有答案。 */}
      {type !== 'split' && !cashFlow && (
        <label>{type === 'dividend' ? '配息股數' : '股數'}
          <input type="number" min="1" step="1" value={shares}
                 onChange={(e) => setShares(e.target.value)} required />
        </label>
      )}
      <label>
        {type === 'split' ? '倍率(1:4 分割填 4)'
          : type === 'dividend' ? '每股配息'
          : cashFlow ? '金額' : foreign ? `價格(${currency})` : '價格'}
        <input type="number" min="0" step={type === 'split' ? '0.01' : '0.001'}
               value={price} onChange={(e) => setPrice(e.target.value)} required />
      </label>
      {foreign && type !== 'split' && (
        <label>成交匯率(1 {currency} = ? 新台幣)
          <input type="number" min="0" step="0.001" value={fxRate}
                 onChange={(e) => setFxRate(e.target.value)} required />
        </label>
      )}
      <label>{foreign ? `手續費(${currency})` : '手續費'}
        <input type="number" min="0" step="1" value={fee}
               onChange={(e) => { setFee(e.target.value); setTouched((t) => ({ ...t, fee: true })) }} />
      </label>
      <label>交易稅
        <input type="number" min="0" step="1" value={tax}
               onChange={(e) => { setTax(e.target.value); setTouched((t) => ({ ...t, tax: true })) }} />
      </label>
      <button type="submit" disabled={!valid}>{editingTransaction ? '儲存修改' : '新增'}</button>
    </form>
  )
}
