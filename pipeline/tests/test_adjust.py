from datetime import date

import pytest

from alpha_track.adjust import adjust_prices
from alpha_track.models import DividendRecord, PriceRecord, SplitRecord


def raw(code: str, d: date, close: float) -> PriceRecord:
    return PriceRecord(code=code, date=d, open=close, high=close, low=close,
                       close=close, volume=1, adj_close=close)


def test_no_events_returns_raw_prices_unchanged():
    rows = [raw("X", date(2026, 1, 2), 10.0), raw("X", date(2026, 1, 5), 11.0)]
    out = adjust_prices(rows, [], [])
    assert [p.adj_close for p in out] == [10.0, 11.0]
    assert [p.close for p in out] == [10.0, 11.0]


def test_empty_series():
    assert adjust_prices([], [], []) == []


def test_dividend_scales_history_before_the_ex_date_only():
    """除息日前一天收 50、配 2 元:之前的價格乘上 48/50,之後不動。
    除息當天開在 48 不是虧損 —— 還原後那一天的報酬應該是零。"""
    rows = [raw("X", date(2026, 7, 20), 49.0),
            raw("X", date(2026, 7, 21), 50.0),
            raw("X", date(2026, 7, 22), 48.0),
            raw("X", date(2026, 7, 23), 48.5)]
    div = [DividendRecord("X", date(2026, 7, 22), None, 2.0)]
    out = adjust_prices(rows, div, [])
    assert out[2].adj_close == 48.0 and out[3].adj_close == 48.5
    assert out[1].adj_close == pytest.approx(48.0)
    assert out[0].adj_close == pytest.approx(49.0 * 48 / 50)
    # 只做分割還原的 close 不受配息影響
    assert [p.close for p in out] == [49.0, 50.0, 48.0, 48.5]


def test_reverse_split_matches_the_real_00715L_case():
    """00715L:2025-12-02 收 10.43,停止買賣,12-10 以參考價 20.86 恢復買賣。
    舊做法因為 Yahoo 沒還原,只能把 2025-12-10 以前的歷史全丟掉。"""
    rows = [raw("00715L", date(2025, 12, 1), 10.52),
            raw("00715L", date(2025, 12, 2), 10.43),
            raw("00715L", date(2025, 12, 10), 20.08)]
    split = [SplitRecord("00715L", date(2025, 12, 10), 10.43, 20.86)]
    out = adjust_prices(rows, [], split)
    assert out[1].close == pytest.approx(20.86)
    assert out[0].close == pytest.approx(21.04)
    assert out[1].adj_close == pytest.approx(20.86)
    assert out[2].adj_close == 20.08
    # 恢復買賣當天的真實報酬是 20.08 / 20.86 − 1,不是 +92%
    assert out[2].adj_close / out[1].adj_close - 1 == pytest.approx(-0.0374, abs=1e-3)


def test_forward_split_scales_history_down():
    rows = [raw("0052", date(2025, 11, 14), 245.3),
            raw("0052", date(2025, 11, 26), 35.5)]
    split = [SplitRecord("0052", date(2025, 11, 26), 245.3, 35.04)]
    out = adjust_prices(rows, [], split)
    assert out[0].close == pytest.approx(245.3 / 7)


def test_split_and_dividend_compose():
    """分割前的配息,配息倍率以當時的原始價計算,再疊上分割倍率。"""
    rows = [raw("X", date(2025, 1, 2), 100.0),
            raw("X", date(2025, 1, 3), 95.0),   # 除息 5 元
            raw("X", date(2025, 6, 2), 96.0),
            raw("X", date(2025, 6, 10), 24.0)]  # 1:4 分割
    div = [DividendRecord("X", date(2025, 1, 3), None, 5.0)]
    split = [SplitRecord("X", date(2025, 6, 10), 96.0, 24.0)]
    out = adjust_prices(rows, div, split)
    assert out[2].adj_close == pytest.approx(24.0)
    assert out[1].adj_close == pytest.approx(95.0 / 4)
    assert out[0].adj_close == pytest.approx(100.0 * 0.95 / 4)
    assert out[0].close == pytest.approx(25.0)


def test_event_on_a_missing_day_attaches_to_the_next_trading_day():
    """來源缺了除息當天的價格時,倍率仍要切在除息日前後,而不是被忽略。"""
    rows = [raw("X", date(2026, 7, 20), 50.0),
            raw("X", date(2026, 7, 23), 48.0)]
    div = [DividendRecord("X", date(2026, 7, 21), None, 2.0)]
    out = adjust_prices(rows, div, [])
    assert out[0].adj_close == pytest.approx(48.0)


def test_events_before_the_series_or_after_it_are_ignored():
    rows = [raw("X", date(2026, 7, 20), 50.0), raw("X", date(2026, 7, 21), 51.0)]
    div = [DividendRecord("X", date(2020, 1, 1), None, 2.0),
           DividendRecord("X", date(2027, 1, 1), None, 2.0)]
    out = adjust_prices(rows, div, [])
    assert [p.adj_close for p in out] == [50.0, 51.0]


def test_a_dividend_larger_than_the_price_is_skipped_not_applied():
    """倍率變負數會讓整段歷史全毀;這只可能是資料錯誤。"""
    rows = [raw("X", date(2026, 7, 20), 5.0), raw("X", date(2026, 7, 21), 5.0)]
    div = [DividendRecord("X", date(2026, 7, 21), None, 50.0)]
    out = adjust_prices(rows, div, [])
    assert out[0].adj_close == 5.0


def test_split_factor_snaps_to_integer_ratio():
    assert SplitRecord("X", date(2025, 2, 19), 2.04, 12.23).factor == 6.0
    assert SplitRecord("X", date(2025, 6, 11), 170.15, 24.3).factor == pytest.approx(1 / 7)
    assert SplitRecord("X", date(2025, 6, 11), 10.0, 15.0).factor == 1.5
