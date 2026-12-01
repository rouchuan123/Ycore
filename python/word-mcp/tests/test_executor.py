import asyncio
import threading
import pytest
from ycore_word_mcp.executor import WordExecutor
from ycore_word_mcp.errors import WordError


@pytest.mark.asyncio
async def test_sta_owner_and_serial_execution():
    ids = []
    class Backend:
        def __init__(self): ids.append(threading.get_ident())
        def pump(self): pass
        def read(self):
            ids.append(threading.get_ident())
            return {"ok":True}
        def close(self): ids.append(threading.get_ident())
    worker = WordExecutor(Backend)
    await asyncio.gather(*(worker.call("read") for _ in range(4)))
    worker.close()
    assert len(set(ids)) == 1
    assert ids[0] != threading.get_ident()
    with pytest.raises(WordError,match="服务已关闭"):
        await worker.call("read")


@pytest.mark.asyncio
async def test_timeout_does_not_overlap_com_calls():
    started = threading.Event()
    release = threading.Event()
    calls = []
    class Backend:
        def pump(self): pass
        def read(self):
            calls.append("start")
            started.set()
            release.wait(3)
            calls.append("end")
        def close(self): pass
    worker = WordExecutor(Backend,timeout=0.05)
    try:
        with pytest.raises(WordError) as error:
            await worker.call("read")
        assert error.value.code == "EXECUTION_STATE_UNKNOWN"
        assert started.is_set()
        with pytest.raises(WordError):
            await worker.call("read")
        assert calls == ["start"]
    finally:
        release.set()
        worker.close()


@pytest.mark.asyncio
async def test_cancel_inflight_write_does_not_report_rollback_or_overlap_next_call():
    started = threading.Event()
    release = threading.Event()
    writes = []
    class Backend:
        def pump(self): pass
        def write(self):
            started.set()
            release.wait(3)
            writes.append("applied")
            return {"execution_status":"applied"}
        def read(self): return list(writes)
        def close(self): pass
    worker = WordExecutor(Backend,timeout=5)
    task = asyncio.create_task(worker.call("write"))
    try:
        assert await asyncio.to_thread(started.wait,2)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        read = asyncio.create_task(worker.call("read"))
        await asyncio.sleep(.05)
        assert not read.done()
        release.set()
        assert await read == ["applied"]
    finally:
        release.set()
        worker.close()
