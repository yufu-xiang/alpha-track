/**
 * 追蹤差異與追蹤誤差(計劃書 IDX-01)。
 *
 * - 追蹤差異(TD):ETF 累積總報酬 − 目標指數累積總報酬,單位是百分點。
 * - 追蹤誤差(TE):相同頻率的「ETF 期間報酬 − 指數期間報酬」的樣本標準差 × √年化期數。
 *
 * 兩者都要求口徑相同:ETF 用含息總報酬,指數也必須是總報酬指數;
 * 拿價格指數比會把配息算成「贏過指數」。口徑不同時回傳 null,不硬算。
 *
 * 目前沒有免費、可合法再散布的目標指數歷史,網站上這兩項顯示為不提供;
 * 這裡的計算先備妥並經過測試,資料來源到位即可接上。
 */
import { alignByDate, periodReturns, sampleStdev, totalReturn, type DatedValue } from './analytics'

export type ReturnBasis = 'total_return' | 'price'

export interface TrackingInput {
  etf: DatedValue[]
  index: DatedValue[]
  etfBasis: ReturnBasis
  indexBasis: ReturnBasis
  periodsPerYear: number
}

export interface TrackingResult {
  /** 小數;0.01 = 1 個百分點 */
  trackingDifference: number
  trackingError: number | null
  from: string
  to: string
  observations: number
}

export function tracking(input: TrackingInput): TrackingResult | null {
  if (input.etfBasis !== input.indexBasis) return null
  const { dates, values } = alignByDate([input.etf, input.index])
  if (dates.length < 2) return null
  const [etf, index] = values as [number[], number[]]
  const etfTotal = totalReturn(etf[0]!, etf.at(-1)!)
  const indexTotal = totalReturn(index[0]!, index.at(-1)!)
  if (etfTotal === null || indexTotal === null) return null
  const re = periodReturns(etf)
  const ri = periodReturns(index)
  const diffs = re && ri ? re.map((r, i) => r - ri[i]!) : null
  const sd = diffs ? sampleStdev(diffs) : null
  return {
    trackingDifference: etfTotal - indexTotal,
    trackingError: sd === null ? null : sd * Math.sqrt(input.periodsPerYear),
    from: dates[0]!,
    to: dates.at(-1)!,
    observations: dates.length,
  }
}
