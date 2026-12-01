import pytest


@pytest.fixture(autouse=True)
def isolated_word_journal(tmp_path,monkeypatch):
    monkeypatch.setenv("YCORE_WORD_DATA_DIR",str(tmp_path / "journal"))
