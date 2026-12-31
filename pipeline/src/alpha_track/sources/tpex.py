"""TPEx OpenAPI adapter(上櫃 ETF)。端點與欄位名依 docs/data-sources.md。

規格 §3.1 把上櫃列為獨立來源是有原因的:債券型 ETF(代號結尾 B,如 00679B)
幾乎全在上櫃,TWSE 的端點查不到。實測單日 1011 檔上櫃證券中含 117 檔 ETF。

用 tpex_mainboard_quotes 而非 tpex_mainboard_daily_close_quotes:
兩者的 ETF 代碼集合相同,但後者含大量債券代碼,體積大 10 倍(4.15MB / 10634 筆)。
"""
from __future__ import annotations

from datetime import date

from ..models import DividendRecord, EtfProfile, PriceRecord
from .base import parse_roc_compact, to_float

EXCHANGE = "TPEX"


def parse_tpex_daily(payload: list[dict], trade_date: date) -> list[PriceRecord]:
    """解析上櫃收盤行情。無成交的列以 '----' 表示,一律略過而非寫入零價。

    日期取自該列自己的 Date,理由同 parse_twse_daily(ledger R19)。
    """
    rows: list[PriceRecord] = []
    for item in payload:
        code = str(item.get("SecuritiesCompanyCode", "")).strip()
        close = to_float(item.get("Close"))
        if not code or close is None or close <= 0:
            continue
        row_date = parse_roc_compact(item.get("Date")) or trade_date
        volume = to_float(item.get("TradingShares")) or 0.0
        rows.append(PriceRecord(
            code=code, date=row_date,
            open=to_float(item.get("Open")) or close,
            high=to_float(item.get("High")) or close,
            low=to_float(item.get("Low")) or close,
            close=close, volume=int(volume), adj_close=close,
        ))
    return rows


def parse_tpex_profiles(payload: list[dict]) -> list[EtfProfile]:
    """自上櫃行情擷取代號與名稱。

    exchange 標為 TPEX 不只是分類欄位 —— 回補時決定 Yahoo 用 .TWO 還是 .TW
    後綴,標錯會讓整檔回補乾淨地 404(見 docs/data-sources.md 第 8 點)。
    """
    profiles: list[EtfProfile] = []
    for item in payload:
        code = str(item.get("SecuritiesCompanyCode", "")).strip()
        name = str(item.get("CompanyName", "")).strip()
        if not code or not name:
            continue
        profiles.append(EtfProfile(code=code, name=name,
                                   listing_date=None, exchange=EXCHANGE))
    return profiles


def parse_tpex_etf_list(payload: dict) -> list[EtfProfile]:
    """解析櫃買中心 ETF 專區的清單(info.tpex.org.tw/api/etfFilter)。

    上櫃 ETF 的**掛牌日唯一來源**。TWSE 的 ETF 清單只有上市標的,
    每日行情兩邊都不給掛牌日 —— 沒有這份清單,一百多檔債券 ETF 的
    掛牌日全是空的,「成立以來」報酬是否完整也就無從判斷(R14)。
    """
    profiles: list[EtfProfile] = []
    for item in payload.get("data") or []:
        code = str(item.get("stockNo", "")).strip()
        name = str(item.get("stockName", "")).strip()
        raw = str(item.get("listingDate", "")).strip()
        if not code or not name or len(raw) != 8 or not raw.isdigit():
            continue
        profiles.append(EtfProfile(
            code=code, name=name,
            listing_date=date(int(raw[:4]), int(raw[4:6]), int(raw[6:])),
            exchange=EXCHANGE,
            issuer=str(item.get("issuer") or "").strip() or None,
            tracking_index=str(item.get("indexName") or "").strip() or None,
        ))
    return profiles


def parse_tpex_ex_rights(payload: list[dict]) -> list[DividendRecord]:
    """解析上櫃除權除息計算結果表(tpex_exright_daily,只有當日)。

    債券 ETF 幾乎全在上櫃,而且多半月配或季配;證交所的 TWT49U 查不到它們。
    只取現金股利,理由同 twse.parse_twse_ex_rights。
    """
    rows: list[DividendRecord] = []
    for item in payload if isinstance(payload, list) else []:
        code = str(item.get("SecuritiesCompanyCode", "")).strip()
        ex_date = parse_roc_compact(item.get("Date"))
        amount = to_float(item.get("CashDividend"))
        if not code or ex_date is None or amount is None or amount <= 0:
            continue
        rows.append(DividendRecord(
            code=code, ex_date=ex_date, pay_date=None, amount=amount,
            prev_close=to_float(item.get("ClosePriceBeforeExRightsDiviend")),
        ))
    return rows
