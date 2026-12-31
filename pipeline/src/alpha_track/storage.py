"""SQLite 儲存層。規格 §3.3、§3.4。

所有寫入使用 INSERT ... ON CONFLICT DO UPDATE,確保冪等:
同一天重跑任意次數,結果一致且不產生重複列。
"""
from __future__ import annotations

import math
import sqlite3
from collections.abc import Iterable, Sequence
from datetime import date, timedelta
from pathlib import Path
from types import TracebackType

from .models import DividendRecord, EtfProfile, NavRecord, PriceRecord, SplitRecord

SCHEMA = """
CREATE TABLE IF NOT EXISTS etfs (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    listing_date TEXT,
    exchange TEXT NOT NULL,
    category TEXT,
    region TEXT,
    issuer TEXT,
    tracking_index TEXT,
    expense_ratio REAL,
    expense_year INTEGER,
    is_leveraged INTEGER NOT NULL DEFAULT 0,
    is_inverse INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS prices (
    code TEXT NOT NULL,
    date TEXT NOT NULL,
    open REAL, high REAL, low REAL,
    close REAL NOT NULL,
    volume INTEGER,
    adj_close REAL NOT NULL,
    PRIMARY KEY (code, date)
);

CREATE TABLE IF NOT EXISTS navs (
    code TEXT NOT NULL,
    date TEXT NOT NULL,
    nav REAL NOT NULL,
    market_price REAL NOT NULL,
    fund_size REAL,
    PRIMARY KEY (code, date)
);

CREATE TABLE IF NOT EXISTS dividends (
    code TEXT NOT NULL,
    ex_date TEXT NOT NULL,
    pay_date TEXT,
    amount REAL NOT NULL,
    -- 證交所公告的除權息前收盤價。用來還原配息金額的尺度,見 models.py。
    prev_close REAL,
    PRIMARY KEY (code, ex_date)
);

-- 每檔配息的最後抓取時間。
-- 沒有這張表就分不出「這檔從不配息」與「這檔還沒抓過」——
-- 靠 dividends 表是否有資料判斷的話,不配息的 ETF 會被每天重抓一輩子。
-- FinMind 是逐檔端點,351 檔全抓等於每天 351 次請求。
CREATE TABLE IF NOT EXISTS dividend_fetches (
    code TEXT PRIMARY KEY,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS benchmarks (
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    close REAL NOT NULL,
    PRIMARY KEY (name, date)
);

-- ETF 成分股(公會月報,每檔前十大)。
-- 存 code 而非基金名稱:名稱對應在寫入前就做完,對不上的不寫入而是回報,
-- 免得半對半錯的名稱散進資料裡。
CREATE TABLE IF NOT EXISTS holdings (
    code TEXT NOT NULL,
    year_month TEXT NOT NULL,
    rank INTEGER NOT NULL,
    security_code TEXT NOT NULL,
    security_name TEXT,
    security_type TEXT,
    amount REAL,
    weight REAL,
    PRIMARY KEY (code, year_month, rank)
);

-- 分割/反分割(證交所公告)。date 是恢復買賣日。
CREATE TABLE IF NOT EXISTS splits (
    code TEXT NOT NULL,
    date TEXT NOT NULL,
    before_price REAL NOT NULL,
    after_price REAL NOT NULL,
    PRIMARY KEY (code, date)
);

-- 每檔價格歷史的來源。決定匯出時 prices 表裡的數字該怎麼解讀:
--   finmind:close 是原始價,還原價在匯出時由配息與分割計算。
--   其他(含沒有紀錄):舊資料,adj_close 是 Yahoo 回補當時的還原價。
-- 沒有這張表就無法逐檔遷移 —— 對舊資料再還原一次會重複計算配息。
CREATE TABLE IF NOT EXISTS price_sources (
    code TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    fetched_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prices_date ON prices(date);
"""


class Database:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(path)
        self.conn.row_factory = sqlite3.Row

    def __enter__(self) -> Database:
        return self

    def __exit__(self, exc_type: type[BaseException] | None,
                 exc: BaseException | None, tb: TracebackType | None) -> None:
        self.conn.close()

    def init_schema(self) -> None:
        self.conn.executescript(SCHEMA)
        self._migrate()
        self.conn.commit()

    def _migrate(self) -> None:
        """既有資料庫的欄位補齊。

        SCHEMA 用的是 CREATE TABLE IF NOT EXISTS —— 對已經存在的表完全不生效,
        新增欄位不會被套用。線上那份資料庫是累積了三年的歷史,砍掉重建的代價
        極高(淨值來源沒有歷史,重建等於永久失去那些天),所以只能就地遷移。
        """
        for table, column, decl in (
            ("dividends", "prev_close", "REAL"),
            ("etfs", "expense_year", "INTEGER"),
        ):
            cols = {r["name"] for r in
                    self.conn.execute(f"PRAGMA table_info({table})").fetchall()}
            if column not in cols:
                self.conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")

    def upsert_prices(self, records: Iterable[PriceRecord]) -> None:
        rows = [(r.code, r.date.isoformat(), r.open, r.high, r.low,
                 r.close, r.volume, r.adj_close) for r in records]
        if not rows:
            return
        self.conn.executemany(
            """INSERT INTO prices (code, date, open, high, low, close, volume, adj_close)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(code, date) DO UPDATE SET
                 open=excluded.open, high=excluded.high, low=excluded.low,
                 close=excluded.close, volume=excluded.volume,
                 adj_close=excluded.adj_close""",
            rows,
        )
        self.conn.commit()

    def upsert_navs(self, records: Iterable[NavRecord]) -> None:
        rows = [(r.code, r.date.isoformat(), r.nav, r.market_price, r.fund_size)
                for r in records]
        if not rows:
            return
        self.conn.executemany(
            """INSERT INTO navs (code, date, nav, market_price, fund_size)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(code, date) DO UPDATE SET
                 nav=excluded.nav, market_price=excluded.market_price,
                 fund_size=excluded.fund_size""",
            rows,
        )
        self.conn.commit()

    def upsert_dividends(self, records: Iterable[DividendRecord]) -> None:
        rows = [(r.code, r.ex_date.isoformat(),
                 r.pay_date.isoformat() if r.pay_date else None,
                 r.amount, r.prev_close)
                for r in records]
        if not rows:
            return
        # prev_close 用 COALESCE:FinMind 與證交所各補一半的欄位,
        # 後寫的那一方不該把前一方補好的欄位清成 NULL(同 R26)。
        self.conn.executemany(
            """INSERT INTO dividends (code, ex_date, pay_date, amount, prev_close)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(code, ex_date) DO UPDATE SET
                 pay_date=COALESCE(excluded.pay_date, dividends.pay_date),
                 amount=excluded.amount,
                 prev_close=COALESCE(excluded.prev_close, dividends.prev_close)""",
            rows,
        )
        self.conn.commit()

    def upsert_profiles(self, profiles: Iterable[EtfProfile]) -> None:
        rows = [(p.code, p.name,
                 p.listing_date.isoformat() if p.listing_date else None,
                 p.exchange, p.category, p.region, p.issuer, p.tracking_index,
                 p.expense_ratio, p.expense_year,
                 int(p.is_leveraged), int(p.is_inverse))
                for p in profiles]
        if not rows:
            return
        self.conn.executemany(
            """INSERT INTO etfs (code, name, listing_date, exchange, category,
                                 region, issuer, tracking_index, expense_ratio, expense_year,
                                 is_leveraged, is_inverse)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(code) DO UPDATE SET
                 name=excluded.name,
                 exchange=excluded.exchange,
                 is_leveraged=excluded.is_leveraged,
                 is_inverse=excluded.is_inverse,
                 -- 以下欄位由不同來源分別供應:每日行情給名稱但不給掛牌日,
                 -- ETF 靜態清單反之。無條件覆寫會讓後寫入的那一份把對方的
                 -- 欄位抹成 NULL —— 而且是從第二天起才發生,第一天完全正常。
                 -- COALESCE 讓「這個來源不知道」不等於「把它清掉」。
                 listing_date=COALESCE(excluded.listing_date, etfs.listing_date),
                 category=COALESCE(excluded.category, etfs.category),
                 region=COALESCE(excluded.region, etfs.region),
                 issuer=COALESCE(excluded.issuer, etfs.issuer),
                 tracking_index=COALESCE(excluded.tracking_index,
                                         etfs.tracking_index),
                 expense_ratio=COALESCE(excluded.expense_ratio,
                                        etfs.expense_ratio),
                 expense_year=COALESCE(excluded.expense_year,
                                       etfs.expense_year)""",
            rows,
        )
        self.conn.commit()

    def latest_expense_year(self) -> int | None:
        row = self.conn.execute(
            "SELECT MAX(expense_year) AS year FROM etfs"
        ).fetchone()
        return row["year"] if row else None

    def upsert_expenses(self, records: Iterable[tuple[str, int, float]]) -> None:
        rows = list(records)
        if not rows:
            return
        self.conn.executemany(
            """UPDATE etfs SET expense_ratio = ?, expense_year = ?
               WHERE code = ? AND (expense_year IS NULL OR expense_year <= ?)""",
            [(ratio, year, code, year) for code, year, ratio in rows],
        )
        self.conn.commit()

    def get_prices(self, code: str) -> list[PriceRecord]:
        cur = self.conn.execute(
            "SELECT * FROM prices WHERE code = ? ORDER BY date", (code,)
        )
        return [
            PriceRecord(code=r["code"], date=date.fromisoformat(r["date"]),
                        open=r["open"], high=r["high"], low=r["low"],
                        close=r["close"], volume=r["volume"],
                        adj_close=r["adj_close"])
            for r in cur.fetchall()
        ]

    def replace_price_history(self, code: str, records: Sequence[PriceRecord],
                              source: str, fetched_at: date) -> None:
        """以一份完整歷史取代某檔的價格,並記下來源。單一交易完成。

        只刪除到新歷史的最後一天:之後的列是當天稍早寫入的每日行情,
        來源若晚一天更新,整段刪掉會讓這檔今天沒有價格。
        """
        if not records:
            return
        last = max(r.date for r in records).isoformat()
        with self.conn:
            self.conn.execute(
                "DELETE FROM prices WHERE code = ? AND date <= ?", (code, last))
            self.conn.executemany(
                """INSERT INTO prices (code, date, open, high, low, close, volume, adj_close)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(code, date) DO UPDATE SET
                     open=excluded.open, high=excluded.high, low=excluded.low,
                     close=excluded.close, volume=excluded.volume,
                     adj_close=excluded.adj_close""",
                [(r.code, r.date.isoformat(), r.open, r.high, r.low,
                  r.close, r.volume, r.adj_close) for r in records],
            )
            self.conn.execute(
                """INSERT INTO price_sources (code, source, fetched_at) VALUES (?, ?, ?)
                   ON CONFLICT(code) DO UPDATE SET source=excluded.source,
                     fetched_at=excluded.fetched_at""",
                (code, source, fetched_at.isoformat()),
            )

    def price_sources(self) -> dict[str, str]:
        cur = self.conn.execute("SELECT code, source FROM price_sources")
        return {r["code"]: r["source"] for r in cur.fetchall()}

    def upsert_splits(self, records: Iterable[SplitRecord]) -> None:
        rows = [(r.code, r.date.isoformat(), r.before_price, r.after_price)
                for r in records]
        if not rows:
            return
        self.conn.executemany(
            """INSERT INTO splits (code, date, before_price, after_price)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(code, date) DO UPDATE SET
                 before_price=excluded.before_price,
                 after_price=excluded.after_price""",
            rows,
        )
        self.conn.commit()

    def get_splits(self, code: str) -> list[SplitRecord]:
        cur = self.conn.execute(
            "SELECT * FROM splits WHERE code = ? ORDER BY date", (code,))
        return [SplitRecord(code=r["code"], date=date.fromisoformat(r["date"]),
                            before_price=r["before_price"],
                            after_price=r["after_price"])
                for r in cur.fetchall()]

    def split_dates_on(self, day: date) -> set[tuple[str, date]]:
        cur = self.conn.execute(
            "SELECT code FROM splits WHERE date = ?", (day.isoformat(),))
        return {(r["code"], day) for r in cur.fetchall()}

    def get_navs(self, code: str) -> list[NavRecord]:
        cur = self.conn.execute(
            "SELECT * FROM navs WHERE code = ? ORDER BY date", (code,)
        )
        return [
            NavRecord(code=r["code"], date=date.fromisoformat(r["date"]),
                      nav=r["nav"], market_price=r["market_price"],
                      fund_size=r["fund_size"])
            for r in cur.fetchall()
        ]

    def get_all_navs(self) -> list[NavRecord]:
        """依日期、代號排序的全部淨值，供可重現的 recovery.json 使用。"""
        cur = self.conn.execute("SELECT * FROM navs ORDER BY date, code")
        return [
            NavRecord(code=r["code"], date=date.fromisoformat(r["date"]),
                      nav=r["nav"], market_price=r["market_price"],
                      fund_size=r["fund_size"])
            for r in cur.fetchall()
        ]

    def get_dividends(self, code: str) -> list[DividendRecord]:
        cur = self.conn.execute(
            "SELECT * FROM dividends WHERE code = ? ORDER BY ex_date", (code,)
        )
        return [
            DividendRecord(
                code=r["code"], ex_date=date.fromisoformat(r["ex_date"]),
                pay_date=date.fromisoformat(r["pay_date"]) if r["pay_date"] else None,
                amount=r["amount"], prev_close=r["prev_close"])
            for r in cur.fetchall()
        ]

    def upsert_holdings(self, records: Iterable[tuple]) -> None:
        """records 為 (code, year_month, rank, security_code, security_name,
        security_type, amount, weight)。"""
        rows = list(records)
        if not rows:
            return
        self.conn.executemany(
            """INSERT INTO holdings (code, year_month, rank, security_code,
                                     security_name, security_type, amount, weight)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(code, year_month, rank) DO UPDATE SET
                 security_code=excluded.security_code,
                 security_name=excluded.security_name,
                 security_type=excluded.security_type,
                 amount=excluded.amount, weight=excluded.weight""",
            rows,
        )

    def count_prices_on(self, day: date) -> int:
        return self.conn.execute(
            "SELECT COUNT(*) c FROM prices WHERE date = ?",
            (day.isoformat(),)).fetchone()["c"]

    def count_navs_on(self, day: date) -> int:
        return self.conn.execute(
            "SELECT COUNT(*) c FROM navs WHERE date = ?",
            (day.isoformat(),)).fetchone()["c"]

    def previous_trading_day(self, day: date) -> date | None:
        """資料庫裡早於 `day` 的最後一個有價格的日子。

        用「資料庫裡的前一天」而不是「日曆前一天」:連假之後拿一個
        沒有資料的日期當基準,任何比較都會誤判成腰斬。
        """
        row = self.conn.execute(
            "SELECT MAX(date) d FROM prices WHERE date < ?",
            (day.isoformat(),)).fetchone()
        return date.fromisoformat(row["d"]) if row and row["d"] else None

    def count_dividends_with_prev_close(self) -> int:
        return self.conn.execute(
            "SELECT COUNT(*) c FROM dividends WHERE prev_close IS NOT NULL"
        ).fetchone()["c"]

    def latest_holdings_month(self) -> str | None:
        """已抓到的最新月份(`YYYYMM`)。用來決定要不要再抓。

        公會的資料是月報,每月第 10 個營業日更新 —— 每天重抓是白費,
        而且是對一個公益性質的網站白費。
        """
        row = self.conn.execute(
            "SELECT MAX(year_month) AS m FROM holdings"
        ).fetchone()
        return row["m"] if row and row["m"] else None

    def holdings_month_counts(self) -> list[tuple[str, int]]:
        """最近兩期有前十大資料的 ETF 數，供來源覆蓋率健康檢查。"""
        rows = self.conn.execute(
            """SELECT year_month, COUNT(DISTINCT code) AS count
               FROM holdings GROUP BY year_month
               ORDER BY year_month DESC LIMIT 2"""
        ).fetchall()
        return [(row["year_month"], row["count"]) for row in rows]

    def get_holdings(self, code: str) -> list[dict]:
        """某檔 ETF 最新月份的持股,依名次排序。"""
        cur = self.conn.execute(
            """SELECT * FROM holdings WHERE code = ?
               AND year_month = (SELECT MAX(year_month) FROM holdings WHERE code = ?)
               ORDER BY rank""",
            (code, code),
        )
        return [dict(r) for r in cur.fetchall()]

    def codes_with_holdings(self) -> list[str]:
        cur = self.conn.execute(
            "SELECT DISTINCT code FROM holdings ORDER BY code")
        return [r["code"] for r in cur.fetchall()]

    def has_prev_close_for_year(self, year: int) -> bool:
        """該年是否已經補過除權息前收盤價。

        用「有沒有資料」而非「抓過沒有」當快門是刻意的:某些年份可能真的
        一筆 ETF 除息都沒有(極早期),那時重抓一次的成本遠低於多維護一張
        抓取紀錄表。實務上 2015 年之後每年都有數百筆。
        """
        row = self.conn.execute(
            "SELECT 1 FROM dividends WHERE prev_close IS NOT NULL "
            "AND ex_date >= ? AND ex_date <= ? LIMIT 1",
            (f"{year}-01-01", f"{year}-12-31"),
        ).fetchone()
        return row is not None

    def trading_days(self) -> list[date]:
        """全市場交易日曆,由已收錄的價格日期推導。"""
        cur = self.conn.execute("SELECT DISTINCT date FROM prices ORDER BY date")
        return [date.fromisoformat(r["date"]) for r in cur.fetchall()]

    def latest_price_date(self) -> date | None:
        cur = self.conn.execute("SELECT MAX(date) AS d FROM prices")
        row = cur.fetchone()
        return date.fromisoformat(row["d"]) if row and row["d"] else None

    def latest_complete_price_date(self, min_coverage: float = 0.90) -> date | None:
        """最近一個具代表性的全市場日期。

        不能直接取 ``MAX(date)``：行情端點可能在更新途中只先出現少數標的，
        新掛牌 ETF 的歷史回補也可能比官方全市場批次多一天。若讓那幾筆推進
        全站基準日，絕大多數 ETF 的 D1 會變成空值，驗證閘門也只剩幾筆基準。

        完整度以資料庫曾出現過的最高單日檔數為母體。這比 etfs 表總數穩健：
        etfs 可能含已下市或尚未拿到價格的標的，而最高單日檔數會隨市場成長。
        """
        if not 0 < min_coverage <= 1:
            raise ValueError("min_coverage 必須介於 0 與 1 之間")
        rows = self.conn.execute(
            """SELECT date, COUNT(DISTINCT code) AS n
               FROM prices GROUP BY date ORDER BY date DESC"""
        ).fetchall()
        if not rows:
            return None
        high_water = max(r["n"] for r in rows)
        required = max(1, math.ceil(high_water * min_coverage))
        chosen = next((r["date"] for r in rows if r["n"] >= required), None)
        return date.fromisoformat(chosen) if chosen else None

    def market_days(self, min_coverage: float = 0.5) -> list[date]:
        """全市場交易日曆:當天有價格的檔數達到歷史最高單日檔數的 min_coverage。

        直接取所有出現過的日期不行:新掛牌回補可能比全市場批次多出一天,
        而少數標的的孤立日期會讓其他每一檔都看起來「缺了那天」。
        門檻取一半而不是 latest_complete_price_date 的九成:這裡要的是
        「那天有開市」,早年掛牌的 ETF 本來就少,九成會把早年全部排除。
        """
        rows = self.conn.execute(
            "SELECT date, COUNT(*) AS n FROM prices GROUP BY date ORDER BY date"
        ).fetchall()
        if not rows:
            return []
        # 以「到那天為止的最高檔數」為母體,早年檔數少不代表沒開市。
        out, high = [], 0
        for r in rows:
            high = max(high, r["n"])
            if r["n"] >= high * min_coverage:
                out.append(date.fromisoformat(r["date"]))
        return out

    def latest_closes_on_or_before(self, day: date) -> dict[str, float]:
        """每檔在指定日期以前的最近收盤價，一次查完避免逐檔 N+1 查詢。"""
        cur = self.conn.execute(
            """SELECT p.code, p.close
               FROM prices p
               JOIN (
                 SELECT code, MAX(date) AS date
                 FROM prices WHERE date <= ? GROUP BY code
               ) latest ON latest.code = p.code AND latest.date = p.date""",
            (day.isoformat(),),
        )
        return {r["code"]: r["close"] for r in cur.fetchall()}

    def get_profiles(self) -> dict[str, EtfProfile]:
        cur = self.conn.execute("SELECT * FROM etfs")
        return {
            r["code"]: EtfProfile(
                code=r["code"], name=r["name"],
                listing_date=(date.fromisoformat(r["listing_date"])
                              if r["listing_date"] else None),
                exchange=r["exchange"], category=r["category"], region=r["region"],
                issuer=r["issuer"], tracking_index=r["tracking_index"],
                expense_ratio=r["expense_ratio"], expense_year=r["expense_year"],
                is_leveraged=bool(r["is_leveraged"]),
                is_inverse=bool(r["is_inverse"]))
            for r in cur.fetchall()
        }

    def codes_needing_history(self, min_rows: int, source: str, gap_days: int,
                              retry_days: int, today: date | None = None) -> list[str]:
        """需要(重新)回補完整歷史的代號,依急迫程度排序。

        1. 價格列數少於 min_rows:新掛牌或首次執行,不補就沒有任何多期間報酬。
        2. 最早一筆價格比掛牌日晚 gap_days 天以上:歷史有缺口,長期報酬是 null。
        3. 其餘尚未改用 source 的舊資料。

        已經來自 source 的代號只在 1、2 的情況才會再補,而且缺口要等
        retry_days 天才重試 —— 來源本身就沒有更早的資料時,天天重抓只是浪費。
        排序讓分批遷移時,畫面上真正缺資料的那幾檔先修好。
        """
        retry_before = ((today or date.today())
                        - timedelta(days=retry_days)).isoformat()
        cur = self.conn.execute(
            """SELECT p.code, COUNT(*) AS n, MIN(p.date) AS first,
                      e.listing_date, s.source, s.fetched_at
               FROM prices p
               LEFT JOIN etfs e ON e.code = p.code
               LEFT JOIN price_sources s ON s.code = p.code
               GROUP BY p.code ORDER BY p.code"""
        )
        urgent, gapped, legacy = [], [], []
        for r in cur.fetchall():
            if r["n"] < min_rows:
                urgent.append(r["code"])
                continue
            migrated = r["source"] == source
            listing = r["listing_date"]
            if listing and (date.fromisoformat(r["first"])
                            - date.fromisoformat(listing)).days > gap_days:
                if not migrated or r["fetched_at"] < retry_before:
                    gapped.append(r["code"])
            elif not migrated:
                legacy.append(r["code"])
        return urgent + gapped + legacy

    def record_dividend_fetch(self, code: str, fetched_at: date) -> None:
        """記下某檔配息的抓取時間。重複記錄為更新,不新增列。"""
        self.conn.execute(
            """INSERT INTO dividend_fetches (code, fetched_at) VALUES (?, ?)
               ON CONFLICT(code) DO UPDATE SET fetched_at=excluded.fetched_at""",
            (code, fetched_at.isoformat()),
        )
        self.conn.commit()

    def codes_needing_dividends(
        self, max_age_days: int, today: date | None = None
    ) -> list[str]:
        """需要抓(或重抓)配息的代號:從未抓過,或距上次抓取超過 max_age_days。

        配息一年才變幾次,不必天天抓;但也不能抓一次就不再更新。
        """
        cutoff = ((today or date.today()) - timedelta(days=max_age_days)).isoformat()
        cur = self.conn.execute(
            """SELECT DISTINCT p.code FROM prices p
               LEFT JOIN dividend_fetches f ON f.code = p.code
               WHERE f.fetched_at IS NULL OR f.fetched_at < ?
               ORDER BY p.code""",
            (cutoff,),
        )
        return [r["code"] for r in cur.fetchall()]

    def upsert_benchmark(self, name: str, rows: Iterable[tuple[date, float]]) -> None:
        data = [(name, d.isoformat(), c) for d, c in rows]
        if not data:
            return
        self.conn.executemany(
            """INSERT INTO benchmarks (name, date, close) VALUES (?, ?, ?)
               ON CONFLICT(name, date) DO UPDATE SET close=excluded.close""",
            data,
        )
        self.conn.commit()

    def get_benchmark(self, name: str) -> dict[date, float]:
        cur = self.conn.execute(
            "SELECT date, close FROM benchmarks WHERE name = ?", (name,)
        )
        return {date.fromisoformat(r["date"]): r["close"] for r in cur.fetchall()}

    def all_codes(self) -> list[str]:
        cur = self.conn.execute("SELECT code FROM etfs ORDER BY code")
        codes = [r["code"] for r in cur.fetchall()]
        if codes:
            return codes
        cur = self.conn.execute("SELECT DISTINCT code FROM prices ORDER BY code")
        return [r["code"] for r in cur.fetchall()]
