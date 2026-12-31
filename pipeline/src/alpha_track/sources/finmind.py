"""FinMind adapter。原始日價、配息、分割 —— 自行計算還原股價的三項輸入(規格 §4.1)。"""
from __future__ import annotations

from datetime import date

from ..models import DividendRecord, PriceRecord, SplitRecord
from .base import to_float


def parse_finmind_dividends(payload: dict) -> list[DividendRecord]:
    """解析配息資料(dataset=TaiwanStockDividend,免費層可用)。

    回應層級的 status/msg 與 HTTP status 分離,兩者都要檢查 ——
    免費層存取付費 dataset 時是 HTTP 400 加 status=400,
    但單靠 data 是否為空無法區分「查詢失敗」與「這檔沒配過息」。

    此 dataset 同時含股票股利與現金股利欄位,且日期欄位可能是空字串
    (實測 StockExDividendTradingDate 與 AnnouncementDate 常為 "")。
    只取現金股利:ETF 的還原價調整來自配息,配股在 ETF 幾乎不存在。
    """
    _check_status(payload)

    items = payload.get("data") or []
    rows: list[DividendRecord] = []
    for item in items:
        code = str(item.get("stock_id", "")).strip()
        ex_raw = str(item.get("CashExDividendTradingDate") or item.get("date") or "").strip()
        amount = to_float(item.get("CashEarningsDistribution"))
        if not code or not ex_raw or amount is None or amount <= 0:
            continue
        pay_raw = str(item.get("CashDividendPaymentDate") or "").strip()
        rows.append(DividendRecord(
            code=code,
            ex_date=date.fromisoformat(ex_raw),
            pay_date=date.fromisoformat(pay_raw) if pay_raw else None,
            amount=amount,
        ))
    return rows


def _check_status(payload: dict) -> None:
    if payload.get("status") not in (None, 200):
        raise ValueError(f"FinMind 查詢未成功:{payload.get('msg')}")


def parse_finmind_prices(payload: dict, code: str) -> list[PriceRecord]:
    """解析原始日價(dataset=TaiwanStockPrice,免費層可回溯至上市日)。

    存的是**原始**收盤價,close 與 adj_close 相同;還原在匯出時由
    adjust.adjust_prices 依配息與分割計算。

    無成交的日子回傳整列零價(實測 00715L 2018-02-07),一律略過 ——
    寫進去會被當成一天跌 100%。
    """
    _check_status(payload)
    rows: list[PriceRecord] = []
    for item in payload.get("data") or []:
        if str(item.get("stock_id", "")).strip() != code:
            continue
        close = to_float(item.get("close"))
        day = str(item.get("date") or "").strip()
        if close is None or close <= 0 or not day:
            continue
        rows.append(PriceRecord(
            code=code, date=date.fromisoformat(day),
            open=to_float(item.get("open")) or close,
            high=to_float(item.get("max")) or close,
            low=to_float(item.get("min")) or close,
            close=close,
            volume=int(to_float(item.get("Trading_Volume")) or 0),
            adj_close=close,
        ))
    return rows


def parse_finmind_splits(payload: dict) -> list[SplitRecord]:
    """解析分割/反分割/面額變更(dataset=TaiwanStockSplitPrice,免費層可全市場查詢)。

    三種都是同一件事:同一份資產換了單位數,價格尺度跟著變。
    Yahoo 的 adjclose 不一定有還原這些事件,而且回應裡完全沒有提到
    (實測 00715L、0052 等 8 檔 ETF),所以需要官方的事件清單。
    """
    _check_status(payload)
    rows: list[SplitRecord] = []
    for item in payload.get("data") or []:
        code = str(item.get("stock_id", "")).strip()
        day = str(item.get("date") or "").strip()
        before = to_float(item.get("before_price"))
        after = to_float(item.get("after_price"))
        if not code or not day or not before or not after or before <= 0 or after <= 0:
            continue
        rows.append(SplitRecord(code=code, date=date.fromisoformat(day),
                                before_price=before, after_price=after))
    return rows
