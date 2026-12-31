/**
 * 個股頁的「資料來源與品質」。計劃書 DATA-01:來源、最新有效日期、首次資料日期、
 * 實際掛牌日期、幣別、報酬口徑、調整方式與品質狀態都要看得到。
 */
import { formatDate } from '../lib/format'
import {
  ADJUSTMENT_LABELS, SOURCE_LABELS, flagLabel, visibleFlags,
} from '../lib/quality'
import type { DataQuality } from '../types'

const STATUS_TEXT = {
  ok: '未發現需要留意的問題',
  warning: '有需要留意的提醒(數字照常計算)',
  excluded: '資料疑似有誤:不列入排行名次、不可用於回測',
} as const

export function DataQualityPanel({ quality, listingDate }: {
  quality: DataQuality | null | undefined
  listingDate: string | null
}) {
  if (!quality) {
    return (
      <section className="content-panel">
        <p className="eyebrow">DATA SOURCE</p>
        <h2 className="standalone-heading">資料來源與品質</h2>
        <p className="detail__caveat">這份資料沒有附上品質資訊(可能是舊版資料)。</p>
      </section>
    )
  }
  const flags = visibleFlags(quality)
  const infos = quality.flags.filter((f) => f.level === 'info')
  return (
    <section className="content-panel" aria-labelledby="quality-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">DATA SOURCE</p>
          <h2 id="quality-heading">資料來源與品質</h2></div>
        <span className="quality-panel__status">
          {quality.status !== 'ok' && (
            <span className={`quality-badge quality-badge--${
              quality.status === 'excluded' ? 'critical' : 'warn'}`}>
              {quality.status === 'excluded' ? '待確認' : '提醒'}
            </span>
          )}
          {STATUS_TEXT[quality.status]}
        </span>
      </div>
      <dl className="facts">
        <dt>價格來源</dt><dd>{SOURCE_LABELS[quality.source] ?? quality.source}</dd>
        <dt>還原方式</dt><dd>{ADJUSTMENT_LABELS[quality.adjustment] ?? quality.adjustment}</dd>
        <dt>報酬口徑</dt>
        <dd>{quality.return_basis === 'total_return' ? '含息總報酬(配息再投入)' : quality.return_basis}</dd>
        <dt>幣別</dt><dd>{quality.currency === 'TWD' ? '新台幣' : quality.currency}</dd>
        <dt>掛牌日</dt><dd>{formatDate(listingDate)}</dd>
        <dt>首筆價格</dt><dd>{formatDate(quality.first_date)}</dd>
        <dt>最新價格</dt><dd>{formatDate(quality.last_date)}</dd>
      </dl>
      {(flags.length > 0 || infos.length > 0) && (
        <ul className="quality-flags">
          {[...flags, ...infos].map((f, i) => (
            <li key={`${f.type}-${i}`} className={`is-${f.level}`}>
              <strong>{flagLabel(f)}</strong>{f.review && <span className="tag">已人工查核</span>} {f.message}
            </li>
          ))}
        </ul>
      )}
      <p className="detail__caveat">
        檢查門檻觸發只代表「值得留意」,不是錯誤的證明 —— 單日大幅變動常是真實行情。
        只有幾乎確定有誤的情況(跳空倍率貼合整數分割比、新價位持續,而且官方分割紀錄無法解釋)才會被排除。
      </p>
    </section>
  )
}
