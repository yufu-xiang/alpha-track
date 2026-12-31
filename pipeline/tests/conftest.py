"""全套測試共用的 fixture。"""
import pytest

from alpha_track import cli


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    """測試不該真的睡。

    回補對每個代號之間留 0.5 秒間隔(對免費 API 的禮貌),但在測試裡那是
    純粹的浪費 —— 加上這個 fixture 之前,整套測試從 2 秒變成 73 秒。

    放在 conftest 而非單一測試檔:整合測試會跑完整的 update,對三百多個
    代號各睡一次,module 內的 fixture 涵蓋不到它 —— 實測就是這樣讓
    整合測試跑到逾時的。

    專門驗證間隔的那幾個測試會自己再 monkeypatch 一次來記錄呼叫,不受影響。
    """
    monkeypatch.setattr(cli.time, "sleep", lambda _s: None)


@pytest.fixture(autouse=True)
def no_network(request, monkeypatch):
    """測試不得連網(規格 §9.5)。

    run_update / run_backfill 的抓取函式以預設參數注入,測試沒傳的那幾個
    會用真的 —— 新增一個來源時,忘了在某個測試裡傳 None 就會悄悄連網,
    整套測試從 5 秒變成兩分鐘,而且結果取決於外部 API 當下的狀態。
    這裡讓它立刻失敗;各抓取點都有 try 保護,失敗只會被記錄。

    需要 HTTP 替身的測試自己再 monkeypatch 一次即可覆蓋。test_sources 驗的
    正是 fetch_json 本身,它在更底層換掉 HTTP,這裡不擋。

    注意 module 範圍的 fixture 不受這個 function 範圍的替身保護,
    在那裡呼叫 run_update 要自己把每個抓取函式都傳進去。
    """
    from alpha_track.sources import base

    if request.module.__name__.endswith("test_sources"):
        return

    def refuse(url, **_kw):
        raise RuntimeError(f"測試不得連網:{url}")

    monkeypatch.setattr(base, "fetch_json", refuse)
