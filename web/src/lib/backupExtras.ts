/**
 * 完整備份中 2026-12 新增的選填項目:投資計畫、紀律設定、回測設定。
 * 先寫入,再用各自的載入函式讀回驗證;驗證不過的筆數會被丟棄而不是整份失敗。
 */
import type { PersonalBackup } from './portfolioStore'

const KEYS = {
  plans: 'alpha-track:plans',
  discipline: 'alpha-track:discipline',
  backtests: 'alpha-track:backtests',
} as const

export function restoreExtras(personal: PersonalBackup): void {
  try {
    if (personal.plans) localStorage.setItem(KEYS.plans, JSON.stringify({ version: 1, plans: personal.plans }))
    if (personal.discipline) localStorage.setItem(KEYS.discipline, JSON.stringify({ version: 1, ...personal.discipline as object }))
    if (personal.backtests) localStorage.setItem(KEYS.backtests, JSON.stringify({ version: 1, items: personal.backtests }))
  } catch {
    // 無痕模式或配額已滿:交易紀錄的匯入不受影響。
  }
}
