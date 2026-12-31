/** 同指數 ETF 比較(計劃書 IDX-01)。資料來自 pipeline 產出的 indexes.json。 */
import { useEffect, useState } from 'react'
import { loadIndexes, type IndexGroup, type IndexesData } from '../data/loader'
import { formatCompactMoney, formatDate, formatPercent } from '../lib/format'
import { hashFor } from '../lib/route'
import { MetricInfo } from './MetricInfo'

export function useIndexes(): IndexesData | null | undefined {
  const [data, setData] = useState<IndexesData | null | undefined>(undefined)
  useEffect(() => { void loadIndexes().then(setData) }, [])
  return data
}

export function SameIndexTable({ group, current }: { group: IndexGroup; current?: string }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>代號</th><th>名稱</th><th>發行商</th>
            <th>年度總費用率 <MetricInfo termId="expense_ratio" /></th>
            <th>規模</th><th>近 20 日日均成交額</th><th>最新折溢價</th>
            <th>一年</th><th>三年</th><th>五年</th><th>殖利率</th>
            <th>掛牌日</th><th>資料起點</th>
          </tr>
        </thead>
        <tbody>
          {group.members.map((m) => (
            <tr key={m.code} className={m.code === current ? 'is-current' : undefined}>
              <td><a href={hashFor({ name: 'detail', code: m.code })}>{m.code}</a>
                {m.quality_status === 'excluded' && <span className="quality-badge quality-badge--critical"
                  title="資料疑似有誤">待確認</span>}</td>
              <td>{m.name}</td>
              <td>{m.issuer ?? '—'}</td>
              <td>{m.expense_ratio == null ? '—'
                : `${formatPercent(m.expense_ratio).replace('+', '')}(${m.expense_year})`}</td>
              <td>{formatCompactMoney(m.fund_size)}</td>
              <td>{formatCompactMoney(m.avg_turnover)}</td>
              <td>{formatPercent(m.premium_discount)}</td>
              <td>{formatPercent(m.returns.Y1)}</td>
              <td>{formatPercent(m.returns.Y3)}</td>
              <td>{formatPercent(m.returns.Y5)}</td>
              <td>{m.dividend_yield == null ? '—' : formatPercent(m.dividend_yield).replace('+', '')}</td>
              <td>{formatDate(m.listing_date)}</td>
              <td>{formatDate(m.data_start)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const TRACKING_NOTE = '追蹤差異(TD)與追蹤誤差(TE)需要目標指數的總報酬歷史;'
  + '目前沒有免費且可合法再散布的指數歷史來源,因此不提供,也不以台股大盤或其他指數替代。'
  + '同指數 ETF 之間的報酬差異是市價口徑,不是官方追蹤誤差。'

export function SameIndexPanel({ code, trackingIndex }: { code: string; trackingIndex: string | null }) {
  const data = useIndexes()
  const group = data?.groups.find((g) => g.members.some((m) => m.code === code)) ?? null
  return (
    <section className="content-panel" aria-labelledby="same-index-heading">
      <div className="panel-heading">
        <div><p className="eyebrow">SAME INDEX</p>
          <h2 id="same-index-heading">同指數 ETF 與追蹤品質</h2></div>
        <span>目標指數:{trackingIndex ?? '—'}</span>
      </div>
      {data === undefined ? <p className="chart-empty">載入中…</p>
        : data === null ? <p className="chart-empty">同指數資料暫時無法載入。</p>
        : group ? <SameIndexTable group={group} current={code} />
        : <p className="chart-empty">
            {/[AD]$/.test(code)
              ? '主動式 ETF 沒有追蹤目標指數(清單上列的是績效參考指數),不做同指數比較。'
              : '本站資料中沒有其他追蹤相同指數、且槓桿/反向屬性相同的 ETF。'}
          </p>}
      <dl className="cards">
        <div className="card"><dt>追蹤差異 <MetricInfo termId="tracking_difference" /></dt><dd>不提供</dd></div>
        <div className="card"><dt>追蹤誤差 <MetricInfo termId="tracking_error" /></dt><dd>不提供</dd></div>
      </dl>
      <p className="detail__caveat">{TRACKING_NOTE}</p>
    </section>
  )
}
