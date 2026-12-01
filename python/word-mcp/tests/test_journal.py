import pytest
from ycore_word_mcp.journal import OperationJournal
from ycore_word_mcp.errors import WordError


def test_receipts_survive_restart_and_exclude_duplicate_writers(tmp_path):
    path = tmp_path / "operations.db"
    first = OperationJournal(path)
    second = OperationJournal(path)
    try:
        first["pending"] = {"fingerprint":"hash1"}
        assert second.get("pending") == {"fingerprint":"hash1"}
        with pytest.raises(WordError,match="另一个进程"):
            second["pending"] = {"fingerprint":"hash1"}
        first["complete"] = {"fingerprint":"hash2"}
        first.complete("complete",{"execution_status":"applied"})
    finally:
        first.close()
        second.close()
    restored = OperationJournal(path)
    try:
        assert "result" not in restored["pending"]
        assert restored["complete"]["result"]["execution_status"] == "applied"
    finally:
        restored.close()
