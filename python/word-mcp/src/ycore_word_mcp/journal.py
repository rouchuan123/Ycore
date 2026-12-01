"""Crash-resistant operation receipts. Never stores document text or arguments."""
import json
import os
import sqlite3
from pathlib import Path


class OperationJournal:
    def __init__(self, path=None):
        if path is None:
            root = Path(os.environ.get("YCORE_WORD_DATA_DIR") or Path(os.environ.get("LOCALAPPDATA",Path.home())) / "YCore" / "word-mcp")
            root.mkdir(parents=True,exist_ok=True)
            path = root / "operations.sqlite3"
        self.connection = sqlite3.connect(str(path),timeout=5)
        self.connection.execute("PRAGMA synchronous=FULL")
        self.connection.execute("CREATE TABLE IF NOT EXISTS operations (request_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT)")
        self.connection.commit()

    def get(self, request_id):
        row = self.connection.execute("SELECT fingerprint,result FROM operations WHERE request_id=?",(request_id,)).fetchone()
        if not row:
            return None
        value = {"fingerprint":row[0]}
        if row[1] is not None:
            value["result"] = json.loads(row[1])
        return value

    def __contains__(self, request_id):
        return self.get(request_id) is not None

    def __getitem__(self, request_id):
        value = self.get(request_id)
        if value is None:
            raise KeyError(request_id)
        return value

    def __setitem__(self, request_id, value):
        # Unique insert prevents independent MCP instances from starting the same
        # request twice. Completion must use complete(), never replace a receipt.
        try:
            with self.connection:
                self.connection.execute("INSERT INTO operations(request_id,fingerprint) VALUES (?,?)",(request_id,value["fingerprint"]))
        except sqlite3.IntegrityError as error:
            from .errors import WordError
            raise WordError("REQUEST_ALREADY_STARTED","另一个进程已开始此请求，请查询文档状态，勿重复执行。") from error

    def complete(self, request_id, result):
        with self.connection:
            self.connection.execute("UPDATE operations SET result=? WHERE request_id=?",(json.dumps(result,ensure_ascii=False),request_id))

    def close(self):
        self.connection.close()
