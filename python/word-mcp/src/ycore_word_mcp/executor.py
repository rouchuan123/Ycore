"""COM objects are created, used and released only on the owning STA thread."""
import asyncio
from concurrent.futures import Future
from queue import Queue, Empty, Full
from threading import Lock, Thread

from .errors import WordError, translate_error


class WordExecutor:
    def __init__(self, factory, timeout=30):
        self.factory = factory
        self.timeout = timeout
        self.queue = Queue(maxsize=32)
        self.lock = Lock()
        self.thread = None
        self.closed = False

    async def call(self, method, **arguments):
        future = Future()
        with self.lock:
            if self.closed:
                raise WordError("SERVER_CLOSED", "服务已关闭。")
            if self.thread is None:
                self.thread = Thread(target=self._run, name="word-com-sta", daemon=True)
                self.thread.start()
            try:
                self.queue.put_nowait((future, method, arguments))
            except Full:
                raise WordError("WORD_BUSY", "操作队列已满。") from None
        try:
            context_methods={'open_working_copy','finish_working_copy','read_format_map','read_format_differences','audit_format','inspect_format_plan','apply_format_plan','read_structure','search_content','read_section','prepare_format_batch','inspect_format_batch','apply_format_batch'}
            timeout=max(self.timeout,120) if method in context_methods else self.timeout
            return await asyncio.wait_for(asyncio.wrap_future(future), timeout)
        except TimeoutError:
            raise WordError("EXECUTION_STATE_UNKNOWN", "等待 Word 超时，已开始的操作可能仍在执行。请核对状态，勿重复提交修改。") from None

    def _run(self):
        backend = None
        try:
            while True:
                try:
                    future, method, arguments = self.queue.get(timeout=0.1)
                except Empty:
                    if self.closed:
                        break
                    if backend:
                        backend.pump()
                    continue
                if not future.set_running_or_notify_cancel():
                    continue
                try:
                    if self.closed:
                        raise WordError("SERVER_CLOSED", "服务已关闭。")
                    if backend is None:
                        backend = self.factory()
                    future.set_result(getattr(backend, method)(**arguments))
                except Exception as error:
                    future.set_exception(translate_error(error))
        finally:
            if backend:
                backend.close()

    def close(self):
        with self.lock:
            self.closed = True
        if self.thread:
            self.thread.join(timeout=2)
