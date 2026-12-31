/**
 * 回測設定的保存(計劃書 BT-01「可儲存、載入設定,版本化保存」)。
 *
 * 與交易帳本(alpha-track:portfolio)完全分開的鍵:模擬設定不可寫進真實帳本。
 * 讀取時逐筆驗證,一筆壞掉不影響其他筆。
 */
import type { ContributionRule, DividendMode, Rebalance } from './backtest'

const KEY = 'alpha-track:backtests'
export const BACKTEST_STORE_VERSION = 1

export interface StrategyDraft {
  name: string
  allocations: { code: string; weightPct: number }[]
  rebalance: Rebalance
  contribution: ContributionRule
}

export interface BacktestDraft {
  strategies: StrategyDraft[]
  initial: number
  monthly: number
  startMonth: string
  endMonth: string
  dividends: DividendMode
  feeRatePct: number
  minFee: number
  sellTaxPct: number
}

export interface SavedBacktest {
  id: string
  name: string
  savedAt: string
  draft: BacktestDraft
}

const REBALANCE = new Set(['none', 'monthly', 'quarterly', 'semiannual', 'annual'])
const MONTH = /^(\d{4}-\d{2})?$/

function isStrategy(v: unknown): v is StrategyDraft {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<string, unknown>
  return typeof s.name === 'string'
    && Array.isArray(s.allocations) && s.allocations.every((a) => {
      const x = a as Record<string, unknown>
      return typeof x?.code === 'string' && typeof x.weightPct === 'number'
        && Number.isFinite(x.weightPct)
    })
    && typeof s.rebalance === 'string' && REBALANCE.has(s.rebalance)
    && (s.contribution === 'target' || s.contribution === 'underweight')
}

export function isDraft(v: unknown): v is BacktestDraft {
  if (typeof v !== 'object' || v === null) return false
  const d = v as Record<string, unknown>
  const nums = ['initial', 'monthly', 'feeRatePct', 'minFee', 'sellTaxPct']
  return Array.isArray(d.strategies) && d.strategies.length >= 1 && d.strategies.length <= 2
    && d.strategies.every(isStrategy)
    && nums.every((k) => typeof d[k] === 'number' && Number.isFinite(d[k] as number) && (d[k] as number) >= 0)
    && typeof d.startMonth === 'string' && MONTH.test(d.startMonth)
    && typeof d.endMonth === 'string' && MONTH.test(d.endMonth)
    && (d.dividends === 'reinvest' || d.dividends === 'cash')
}

export function loadSavedBacktests(): SavedBacktest[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as { version?: unknown; items?: unknown }
    if (!Array.isArray(parsed.items)) return []
    return parsed.items.filter((item): item is SavedBacktest => {
      const x = item as Record<string, unknown>
      return typeof x?.id === 'string' && typeof x.name === 'string'
        && typeof x.savedAt === 'string' && isDraft(x.draft)
    })
  } catch {
    return []
  }
}

export function saveBacktests(items: SavedBacktest[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: BACKTEST_STORE_VERSION, items }))
    return true
  } catch {
    return false
  }
}
