/**
 * 資料品質的判讀與呈現(計劃書 DATA-01)。資料由 pipeline/quality.py 產生。
 *
 * 只有 critical 會改變數字的用法:不給排行名次、不得用於回測。
 * warning 與 info 只是提醒 —— 門檻觸發不是錯誤的證明。
 */
import type { DataQuality, QualityFlag } from '../types'

export const FLAG_LABELS: Record<string, string> = {
  history_gap: '歷史不完整',
  stale: '資料延遲',
  large_move: '單日大幅變動',
  suspected_split: '疑似未還原分割',
  missing_days: '部分交易日無價格',
  legacy_source: '舊資料來源',
  no_data: '無資料',
  unordered: '日期異常',
  non_positive: '價格異常',
}

export const SOURCE_LABELS: Record<string, string> = {
  finmind: 'FinMind 原始日價(證交所/櫃買中心行情)',
  yahoo: 'Yahoo Finance 還原價(舊資料)',
}

export const ADJUSTMENT_LABELS: Record<string, string> = {
  computed: '本站以原始價、配息與官方分割紀錄自行還原',
  vendor: '使用資料商提供的還原價',
}

export function isExcluded(row: { quality?: DataQuality | null }): boolean {
  return row.quality?.status === 'excluded'
}

/** 需要讓使用者看見的旗標(warning 與 critical),依嚴重度排序。 */
export function visibleFlags(quality: DataQuality | null | undefined): QualityFlag[] {
  if (!quality) return []
  const rank = { critical: 0, warning: 1, info: 2 } as const
  return quality.flags
    .filter((f) => f.level !== 'info')
    .sort((a, b) => rank[a.level] - rank[b.level])
}

export function flagLabel(flag: QualityFlag): string {
  return FLAG_LABELS[flag.type] ?? flag.type
}

/** 排行榜代號旁的小標記。沒有需要提醒的旗標時回傳 null。 */
export function qualityBadge(quality: DataQuality | null | undefined):
  { text: string; tone: 'warn' | 'critical'; title: string } | null {
  const flags = visibleFlags(quality)
  if (flags.length === 0) return null
  const critical = quality!.status === 'excluded'
  return {
    text: critical ? '待確認' : '!',
    tone: critical ? 'critical' : 'warn',
    title: (critical ? '資料疑似有誤,不列入名次:' : '資料提醒:')
      + flags.map((f) => `${flagLabel(f)} — ${f.message}`).join(';'),
  }
}
