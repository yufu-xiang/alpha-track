/** 資產配置的市場曝險結果(工具頁與我的組合共用)。計算在 lib/marketExposure.ts。 */
import { formatPercent } from '../lib/format'
import { CLASS_LABELS, type ExposureClass, type ExposureSummary } from '../lib/marketExposure'
import { MetricInfo } from './MetricInfo'

const pct = (v: number) => formatPercent(v, 1).replace('+', '')
const ORDER: ExposureClass[] = ['equity', 'bond', 'commodity', 'preferred', 'mixed', 'cash']

export function MarketExposureView({ summary }: { summary: ExposureSummary }) {
  const { net, equityByMarket, equityGross } = summary
  const shown = ORDER.filter((k) => k === 'equity' || Math.abs(net[k]) > 1e-9)
  const hasShort = equityGross - Math.abs(net.equity) > 1e-9
  return (
    <div className="market-exposure">
      <dl className="cards">
        <div className="card market-exposure__headline">
          <dt>股票市場曝險(淨) <MetricInfo termId="market_exposure" /></dt>
          <dd>{pct(net.equity)}</dd>
        </div>
        <div className="card"><dt>台股</dt><dd>{pct(equityByMarket.taiwan)}</dd></div>
        <div className="card"><dt>海外股票</dt><dd>{pct(equityByMarket.overseas)}</dd></div>
        {Math.abs(equityByMarket.mixed) > 1e-9 && (
          <div className="card"><dt>台股與海外混合</dt><dd>{pct(equityByMarket.mixed)}</dd></div>
        )}
        {shown.filter((k) => k !== 'equity').map((k) => (
          <div key={k} className="card"><dt>{CLASS_LABELS[k]}{k === 'cash' ? '' : '曝險'}</dt><dd>{pct(net[k])}</dd></div>
        ))}
        {hasShort && <div className="card"><dt>股票總曝險(多空皆計)</dt><dd>{pct(equityGross)}</dd></div>}
      </dl>
      <div className="table-wrap">
        <table>
          <thead><tr><th>標的</th><th>比重</th><th>類別</th><th>曝險倍數</th><th>曝險貢獻</th></tr></thead>
          <tbody>{summary.rows.map((r) => (
            <tr key={r.code}>
              <td>{r.assetClass === 'cash' ? '現金' : `${r.code} ${r.name}`}</td>
              <td>{pct(r.weight)}</td>
              <td>{CLASS_LABELS[r.assetClass]}{r.market === 'taiwan' ? '(台股)' : r.market === 'overseas' ? '(海外)'
                : r.market === 'mixed' ? '(混合)' : ''}</td>
              <td>{r.assetClass === 'cash' ? '—' : `${r.multiplier}×`}</td>
              <td>{r.assetClass === 'cash' ? '—' : formatPercent(r.exposure, 1)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="detail__caveat">
        市場曝險 = Σ(比重 × 曝險倍數):一般 ETF 為 1、正 2 為 2、反 1 為 −1、現金為 0。
        槓桿/反向 ETF 追蹤的是單日倍數,持有超過一天的實際曝險會偏離;這裡是當下的名目曝險。
        多資產(平衡型)與特別股無法可靠拆成股債,單獨列出、不算進股票。
      </p>
    </div>
  )
}
