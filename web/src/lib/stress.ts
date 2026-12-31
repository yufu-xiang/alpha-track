/**
 * 歷史股災壓力測試(計劃書 STRESS-01)。
 *
 * 以日資料重放:在觀察區間的第一個共同交易日依配置買進並持有(不再平衡),
 * 每日估值。峰值、谷底、恢復日都從實際資料計算 —— 預設區間只是觀察範圍,
 * 不代表事件的官方起訖。恢復的判定會往區間之後找到最新資料;到最後都沒回到
 * 前高,就是「尚未恢復」,不宣稱已恢復。
 *
 * ETF 在區間開始時尚未成立(首筆資料晚於區間起點超過 STARTUP_GRACE_DAYS)時,
 * 該組合不計算 —— 不拿指數或其他 ETF 回填。用後來才選定的配置回頭重放,
 * 只是假設回溯,不代表當時能建構這個組合。
 */
import { alignByDate, daysBetween, drawdown, type DatedValue } from './analytics'

export interface CrisisPreset {
  id: string
  label: string
  from: string
  to: string
  note: string
}

export const CRISIS_PRESETS: CrisisPreset[] = [
  { id: 'dotcom', label: '2000 網路泡沫', from: '2000-03-01', to: '2002-10-31',
    note: '本站資料最早自 2003 年起,這段期間沒有可用的 ETF 與大盤報酬指數資料。' },
  { id: 'gfc', label: '2008 金融海嘯', from: '2007-10-01', to: '2009-06-30',
    note: '觀察區間涵蓋 2007 年第四季的高點到 2009 年中。' },
  { id: 'covid', label: '2020 疫情崩跌', from: '2020-01-02', to: '2020-12-31',
    note: '涵蓋 2020 年 1 月的高點、3 月的急跌與之後的反彈。' },
  { id: 'hikes', label: '2022 升息循環', from: '2022-01-03', to: '2023-06-30',
    note: '涵蓋 2022 年初的高點、全年的股債雙跌到 2023 年中。' },
]

export const STARTUP_GRACE_DAYS = 15

export interface StressPortfolio {
  name: string
  allocations: { code: string; weight: number }[]
}

export interface StressResult {
  name: string
  available: boolean
  reason: string | null
  startDate: string | null
  endDate: string | null
  totalReturn: number | null
  maxDrawdown: number | null
  peakDate: string | null
  troughDate: string | null
  peakToTroughDays: number | null
  /** 回到前高的日期;在最新資料前都沒回到為 null */
  recoveryDate: string | null
  troughToRecoveryDays: number | null
  /** 區間內標準化為 100 的走勢 */
  path: DatedValue[]
}

const empty = (name: string, reason: string): StressResult => ({
  name, available: false, reason, startDate: null, endDate: null, totalReturn: null,
  maxDrawdown: null, peakDate: null, troughDate: null, peakToTroughDays: null,
  recoveryDate: null, troughToRecoveryDays: null, path: [],
})

export function stressTest(
  portfolio: StressPortfolio,
  series: Map<string, DatedValue[]>,
  from: string,
  to: string,
): StressResult {
  const codes = portfolio.allocations.filter((a) => a.weight > 0)
  const total = codes.reduce((s, a) => s + a.weight, 0)
  if (codes.length === 0 || Math.abs(total - 1) > 1e-6) {
    return empty(portfolio.name, '配置合計必須為 100%。')
  }
  const lists: DatedValue[][] = []
  for (const a of codes) {
    const s = series.get(a.code)
    if (!s || s.length === 0) return empty(portfolio.name, `${a.code} 沒有價格資料。`)
    if (daysBetween(from, s[0]!.date) > STARTUP_GRACE_DAYS) {
      return empty(portfolio.name, `${a.code} 的資料自 ${s[0]!.date} 起,晚於區間起點,不以其他資料回填。`)
    }
    lists.push(s.filter((p) => p.date >= from))
  }
  const { dates, values } = alignByDate(lists)
  const inWindow = dates.filter((d) => d <= to)
  if (inWindow.length < 2) return empty(portfolio.name, '這段期間沒有足夠的共同交易日。')

  // 買進並持有:每檔的單位數在第一天決定,之後不再調整。
  const value = dates.map((_, t) => codes.reduce(
    (s, a, i) => s + a.weight * values[i]![t]! / values[i]![0]!, 0) * 100)
  const windowValues = value.slice(0, inWindow.length)
  const dd = drawdown(windowValues)!
  // 恢復:從區間內的谷底往後(含區間之後的資料)找回到前高的第一天。
  let recovery: number | null = null
  if (dd.maxDrawdown < 0) {
    const target = windowValues[dd.peakIndex]!
    for (let t = dd.troughIndex + 1; t < value.length; t += 1) {
      if (value[t]! >= target) { recovery = t; break }
    }
  }
  const peakDate = inWindow[dd.peakIndex]!
  const troughDate = inWindow[dd.troughIndex]!
  return {
    name: portfolio.name, available: true, reason: null,
    startDate: inWindow[0]!, endDate: inWindow.at(-1)!,
    totalReturn: windowValues.at(-1)! / windowValues[0]! - 1,
    maxDrawdown: dd.maxDrawdown,
    peakDate: dd.maxDrawdown < 0 ? peakDate : null,
    troughDate: dd.maxDrawdown < 0 ? troughDate : null,
    peakToTroughDays: dd.maxDrawdown < 0 ? daysBetween(peakDate, troughDate) : null,
    recoveryDate: recovery === null ? null : dates[recovery]!,
    troughToRecoveryDays: recovery === null ? null : daysBetween(troughDate, dates[recovery]!),
    path: inWindow.map((date, t) => ({ date, value: windowValues[t]! })),
  }
}
