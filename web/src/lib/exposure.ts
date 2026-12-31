/**
 * 投資組合穿透式分析(計劃書 EXP-01)。
 *
 * 有效持有比重 = Σ(ETF 在組合中的比重 × 該成分股在 ETF 中的比重)。
 *
 * ## 資料限制必須跟著結果走
 *
 * - 成分股來自投信投顧公會月報,**每檔只有前十大**(0050 約 80%,高股息型更低)。
 * - 合併鍵只用證券代號,不用名稱模糊比對 —— 名稱相同的不同證券會被錯誤合併。
 * - 已知權重以外的部分一律是「未知」,**不按比例灌進其他分類**:
 *   已知 + 未知 = 整個組合(100%)。
 * - 債券、期貨、基金中基金沒有成分股資料時,整檔計入未知。
 * - 國家/產業:成分股資料沒有這兩個欄位,只能用 ETF 層級的地區與分類呈現,
 *   並標示為 ETF 層級。
 */
import type { Holdings } from '../types'

export interface ExposureEtf {
  code: string
  name: string
  /** 該 ETF 在組合中的比重(小數) */
  weight: number
  holdings: Holdings | null
  region: string | null
  category: string | null
}

export interface SecurityExposure {
  code: string
  name: string
  /** 有效持有比重(占整個組合) */
  weight: number
  /** 來自哪些 ETF:代號 → 這一檔貢獻的比重 */
  via: Record<string, number>
}

export interface ExposureResult {
  securities: SecurityExposure[]
  /** 已知權重合計(占整個組合) */
  known: number
  /** 1 − known */
  unknown: number
  /** 沒有任何成分股資料的 ETF 與其組合比重 */
  noHoldings: { code: string; weight: number }[]
  /** 各 ETF 成分股的資料月份 */
  asOf: Record<string, string | null>
  byRegion: { label: string; weight: number }[]
  byCategory: { label: string; weight: number }[]
}

export function lookThrough(etfs: ExposureEtf[]): ExposureResult {
  const total = etfs.reduce((s, e) => s + e.weight, 0)
  const norm = total > 0 ? total : 1
  const map = new Map<string, SecurityExposure>()
  const noHoldings: ExposureResult['noHoldings'] = []
  const asOf: Record<string, string | null> = {}
  let known = 0

  for (const etf of etfs) {
    const w = etf.weight / norm
    asOf[etf.code] = etf.holdings?.year_month ?? null
    const items = (etf.holdings?.items ?? []).filter((i) => i.code && i.weight !== null)
    if (items.length === 0) {
      noHoldings.push({ code: etf.code, weight: w })
      continue
    }
    for (const item of items) {
      const contribution = w * item.weight!
      known += contribution
      const entry = map.get(item.code) ?? { code: item.code, name: item.name, weight: 0, via: {} }
      entry.weight += contribution
      entry.via[etf.code] = (entry.via[etf.code] ?? 0) + contribution
      map.set(item.code, entry)
    }
  }

  const group = (key: (e: ExposureEtf) => string | null) => {
    const acc = new Map<string, number>()
    for (const e of etfs) {
      const label = key(e) ?? '未知'
      acc.set(label, (acc.get(label) ?? 0) + e.weight / norm)
    }
    return [...acc].map(([label, weight]) => ({ label, weight })).sort((a, b) => b.weight - a.weight)
  }

  return {
    securities: [...map.values()].sort((a, b) => b.weight - a.weight),
    known,
    unknown: Math.max(0, 1 - known),
    noHoldings,
    asOf,
    byRegion: group((e) => e.region),
    byCategory: group((e) => e.category),
  }
}

/** 超過門檻的單一持股。門檻由使用者設定;只產生中性提示,不給建議。 */
export function concentrated(result: ExposureResult, threshold: number): SecurityExposure[] {
  return result.securities.filter((s) => s.weight > threshold)
}
