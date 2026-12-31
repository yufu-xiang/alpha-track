/**
 * 交易紀錄的儲存。規格 §6.5。
 *
 * **已知風險必須向使用者明示**:存在 localStorage,清除瀏覽器資料、換裝置、
 * 換瀏覽器,紀錄即遺失。因此匯出是必需品而非加分項 —— 超過 30 天未匯出
 * 就提醒。
 *
 * 日後要跨裝置同步,只需替換這一層,交易紀錄的資料模型不變。
 */
import type { Transaction } from './portfolio'
import { DEFAULT_FEE_CONFIG, type FeeConfig } from './fees'
import { PERIODS, RISK_COLUMNS, type PeriodCode, type RiskColumn } from '../types'
import { DEFAULT_PREFS, type Prefs } from './prefs'
import { normalizeFilterPresets, type FilterPreset } from './filterPresets'
import { normalizeWatchHistory, type WatchHistory } from './watchChanges'

const KEY = 'alpha-track:portfolio'
export const EXPORT_REMINDER_DAYS = 30
/** 匯出檔的格式版本。日後改結構時,匯入端才知道怎麼轉換。 */
export const EXPORT_VERSION = 2

export interface PersonalBackup {
  watchlist: string[]
  compare: string[]
  prefs: Prefs
  filterPresets?: FilterPreset[]
  watchHistory?: WatchHistory | null
  /** 以下為 2026-12 新增的選填欄位;舊備份沒有,匯入時不影響。 */
  plans?: unknown[]
  discipline?: unknown
  backtests?: unknown[]
}

export interface PortfolioData {
  transactions: Transaction[]
  fees: FeeConfig
  /** 各 ETF 的目標配置，0 到 1；未設定的代號不出現在物件中。 */
  targets: Record<string, number>
  /** 最後一次匯出的日期(ISO)。從未匯出為 null。 */
  lastExport: string | null
}

export const EMPTY_PORTFOLIO: PortfolioData = {
  transactions: [],
  fees: DEFAULT_FEE_CONFIG,
  targets: {},
  lastExport: null,
}

const TYPES = new Set(['buy', 'sell', 'dividend', 'split', 'deposit', 'withdraw'])
/**
 * 新增交易類型時**必須同步這一行**。漏掉的話,那個類型會在存檔後
 * 被靜默濾掉:畫面上加得進去、重新整理就消失,而且不會有任何錯誤 ——
 * 使用者只會覺得「剛剛加的東西不見了」。分割就發生過這件事。
 */

/** 逐筆檢查。匯入的檔案可能來自舊版本或被手動編輯過。 */
function isTransaction(v: unknown): v is Transaction {
  if (typeof v !== 'object' || v === null) return false
  const t = v as Record<string, unknown>
  return typeof t.id === 'string'
    && typeof t.type === 'string' && TYPES.has(t.type)
    && typeof t.code === 'string' && t.code.length > 0
    && typeof t.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.date)
    && typeof t.shares === 'number' && Number.isFinite(t.shares)
    && typeof t.price === 'number' && Number.isFinite(t.price)
    && typeof t.fee === 'number' && Number.isFinite(t.fee)
    && typeof t.tax === 'number' && Number.isFinite(t.tax)
    && (t.currency === undefined || typeof t.currency === 'string')
    && (t.fxRate === undefined || (typeof t.fxRate === 'number' && Number.isFinite(t.fxRate) && t.fxRate > 0))
}

function validTargets(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const targets: Record<string, number> = {}
  for (const [rawCode, rawWeight] of Object.entries(value)) {
    const code = rawCode.trim().toUpperCase()
    if (!/^([A-Z]+:)?[A-Z0-9]+$/.test(code) || typeof rawWeight !== 'number'
      || !Number.isFinite(rawWeight) || rawWeight < 0 || rawWeight > 1) continue
    targets[code] = rawWeight
  }
  return targets
}

export function loadPortfolio(): PortfolioData {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return EMPTY_PORTFOLIO
    const parsed = JSON.parse(raw) as Partial<PortfolioData>
    return {
      // 逐筆過濾而非整批放棄:一筆壞掉不該讓其他幾百筆交易一起消失。
      transactions: Array.isArray(parsed.transactions)
        ? parsed.transactions.filter(isTransaction)
        : [],
      fees: { ...DEFAULT_FEE_CONFIG, ...(parsed.fees ?? {}) },
      targets: validTargets(parsed.targets),
      lastExport: typeof parsed.lastExport === 'string' ? parsed.lastExport : null,
    }
  } catch {
    return EMPTY_PORTFOLIO
  }
}

export function savePortfolio(data: PortfolioData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(data))
  } catch {
    // 無痕模式或配額已滿。這裡靜默失敗比拋例外好,但**呼叫端必須另外
    // 提醒使用者**:交易紀錄存不進去是嚴重的事,不能像偏好設定那樣算了。
  }
}

/** 寫入 localStorage 是否真的成功。交易紀錄比偏好設定重要,值得驗證。 */
export function canPersist(): boolean {
  try {
    localStorage.setItem(`${KEY}:probe`, '1')
    localStorage.removeItem(`${KEY}:probe`)
    return true
  } catch {
    return false
  }
}

export function toExportFile(data: PortfolioData): string {
  return JSON.stringify(
    { version: EXPORT_VERSION, exportedAt: new Date().toISOString(),
      transactions: data.transactions, fees: data.fees, targets: data.targets },
    null, 2)
}

/** 單檔搬移整個個人工作區；舊版純組合備份仍可匯入。 */
export function toPortableBackup(data: PortfolioData, personal: PersonalBackup): string {
  const base = JSON.parse(toExportFile(data)) as Record<string, unknown>
  return JSON.stringify({ ...base, version: 3, personal }, null, 2)
}

export type ImportResult =
  | { ok: true; transactions: Transaction[]; fees: FeeConfig;
      targets: Record<string, number>; skipped: number; personal: PersonalBackup | null }
  | { ok: false; error: string }

/** 合併備份時以交易 ID 去重；相同 ID 保留本機版本。 */
export function mergeTransactions(current: Transaction[], incoming: Transaction[]): Transaction[] {
  const ids = new Set(current.map((tx) => tx.id))
  return [...current, ...incoming.filter((tx) => {
    if (ids.has(tx.id)) return false
    ids.add(tx.id)
    return true
  })]
}

export function fromExportFile(text: string): ImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: '檔案不是有效的 JSON。' }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: '檔案格式無法辨識。' }
  }
  const obj = parsed as Record<string, unknown>
  if (!Array.isArray(obj.transactions)) {
    return { ok: false, error: '檔案裡沒有交易紀錄。' }
  }
  const all = obj.transactions
  const transactions = all.filter(isTransaction)
  const personal = readPersonalBackup(obj.personal)
  if (obj.version === 3 && personal === null) {
    return { ok: false, error: '完整備份缺少有效的自選清單或顯示偏好。' }
  }
  // 略過幾筆要說出來 —— 靜默丟掉別人的交易紀錄是不可接受的
  return {
    ok: true,
    transactions,
    fees: { ...DEFAULT_FEE_CONFIG, ...(obj.fees as Partial<FeeConfig> ?? {}) },
    targets: validTargets(obj.targets),
    skipped: all.length - transactions.length,
    personal,
  }
}

function readPersonalBackup(value: unknown): PersonalBackup | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (!Array.isArray(raw.watchlist) || !Array.isArray(raw.compare)
      || typeof raw.prefs !== 'object' || raw.prefs === null) return null
  const prefs = raw.prefs as Record<string, unknown>
  const codes = (items: unknown[]) => [...new Set(items.filter(
    (code): code is string => typeof code === 'string' && /^[A-Z0-9]+$/.test(code),
  ))]
  const visibleColumns = Array.isArray(prefs.visibleColumns)
    ? prefs.visibleColumns.filter((c): c is PeriodCode => PERIODS.includes(c))
    : []
  return {
    watchlist: codes(raw.watchlist),
    compare: codes(raw.compare).slice(0, 5),
    ...(Array.isArray(raw.filterPresets)
      ? { filterPresets: normalizeFilterPresets(raw.filterPresets) } : {}),
    ...('watchHistory' in raw
      ? { watchHistory: normalizeWatchHistory(raw.watchHistory) } : {}),
    // 內容由各自的載入函式逐筆驗證(lib/plan、lib/discipline、lib/backtestStore),
    // 這裡只確認型別,避免壞資料讓整份備份匯入失敗。
    ...(Array.isArray(raw.plans) ? { plans: raw.plans } : {}),
    ...(typeof raw.discipline === 'object' && raw.discipline !== null ? { discipline: raw.discipline } : {}),
    ...(Array.isArray(raw.backtests) ? { backtests: raw.backtests } : {}),
    prefs: {
      visibleColumns: visibleColumns.length > 0
        ? visibleColumns : DEFAULT_PREFS.visibleColumns,
      visibleRisk: Array.isArray(prefs.visibleRisk)
        ? prefs.visibleRisk.filter((c): c is RiskColumn => RISK_COLUMNS.includes(c))
        : DEFAULT_PREFS.visibleRisk,
      showLevered: typeof prefs.showLevered === 'boolean'
        ? prefs.showLevered : DEFAULT_PREFS.showLevered,
    },
  }
}

/** 距上次匯出幾天;從未匯出回傳 null。 */
export function daysSinceExport(data: PortfolioData, today: string): number | null {
  if (!data.lastExport) return null
  const d = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${data.lastExport}T00:00:00Z`))
    / 86_400_000
  return Math.floor(d)
}

/** 是否該提醒匯出。有交易但從未匯出、或超過 30 天沒匯出。 */
export function needsExportReminder(data: PortfolioData, today: string): boolean {
  if (data.transactions.length === 0) return false
  const days = daysSinceExport(data, today)
  return days === null || days >= EXPORT_REMINDER_DAYS
}
