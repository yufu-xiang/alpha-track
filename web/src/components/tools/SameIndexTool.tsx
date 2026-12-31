/** 全部同指數分組(計劃書 IDX-01)。 */
import { formatDate } from '../../lib/format'
import { SameIndexTable, TRACKING_NOTE, useIndexes } from '../SameIndex'
import { ToolPage } from './shared'

export function SameIndexTool() {
  const data = useIndexes()
  return (
    <ToolPage title="同指數 ETF 比較">
      <p className="tool-mode">
        追蹤同一個指數、槓桿/反向屬性也相同的 ETF,並排比較成本、規模、流動性與報酬。
      </p>
      {data === undefined ? <p className="chart-empty">載入中…</p>
        : data === null ? <p className="chart-empty">同指數資料暫時無法載入。</p>
        : data.groups.length === 0 ? <p className="chart-empty">目前沒有兩檔以上追蹤相同指數的 ETF。</p>
        : (
          <>
            <p className="tool-note">資料日期 {formatDate(data.data_date)},共 {data.groups.length} 組。</p>
            {data.groups.map((g) => (
              <section key={g.id} className="same-index-group">
                <h3>{g.name}{g.leveraged ? '(槓桿)' : g.inverse ? '(反向)' : ''}</h3>
                <SameIndexTable group={g} />
              </section>
            ))}
          </>
        )}
      <details className="tool-note">
        <summary>判定規則與限制</summary>
        <ul>
          <li>追蹤指數名稱(取自證交所與櫃買中心的官方清單)正規化後完全相同才算同指數;只處理空白、全半形與「臺/台」,不做模糊比對。</li>
          <li>主動式 ETF(代號結尾 A、D)列的是績效參考指數,不納入。</li>
          <li>槓桿、反向屬性必須相同:正 2 與反 1 即使寫同一個基礎指數,追蹤目標也不同。</li>
          <li>{TRACKING_NOTE}</li>
        </ul>
      </details>
    </ToolPage>
  )
}
