import sys
from types import SimpleNamespace
import pytest
from ycore_word_mcp.word import WordBackend
from ycore_word_mcp.errors import WordError


def test_cleanup_releases_mutex_and_ends_record_when_tracking_restore_fails(monkeypatch):
    calls = []
    event = SimpleNamespace(WAIT_OBJECT_0=0, WAIT_ABANDONED=128,
        CreateMutex=lambda *args: 'mutex', WaitForSingleObject=lambda *args: 0,
        ReleaseMutex=lambda mutex: calls.append('release'))
    monkeypatch.setitem(sys.modules,'win32event',event)
    monkeypatch.setitem(sys.modules,'win32api',SimpleNamespace(CloseHandle=lambda handle:calls.append('close')))
    class Doc:
        TrackFormatting=False
        ReadOnly=False
        ProtectionType=-1
        fail=False
        @property
        def TrackRevisions(self): return False
        @TrackRevisions.setter
        def TrackRevisions(self,value):
            if self.fail: raise RuntimeError('disconnected')
    doc=Doc()
    record=SimpleNamespace(IsRecordingCustomRecord=False,
        StartCustomRecord=lambda label:calls.append('start'),EndCustomRecord=lambda:calls.append('end'))
    doc.Application=SimpleNamespace(ActiveDocument=doc,UndoRecord=record)
    backend=object.__new__(WordBackend)
    backend.identity=lambda obj:id(obj)
    with pytest.raises(WordError) as error:
        with backend.mutation(doc,'test'):
            doc.fail=True
    assert error.value.code=='EXECUTION_STATE_UNKNOWN'
    assert calls==['start','end','release','close']
