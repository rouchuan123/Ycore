"""Reproduce heading-format failures without touching user documents."""
import os
import sys
from uuid import uuid4
import pytest

pytestmark=pytest.mark.skipif(sys.platform!='win32' or os.getenv('YCORE_TEST_WORD')!='1',reason='opt-in real Word test')

def test_heading_format_snapshot_recovery_and_undo():
    import pythoncom
    import win32com.client
    from ycore_word_mcp.word import WordBackend
    from ycore_word_mcp.errors import WordError
    pythoncom.CoInitialize()
    app=win32com.client.DispatchEx('Word.Application')
    backend=None
    try:
        app.Visible=False
        doc=app.Documents.Add()
        doc.Content.Text='1 论文选题依据\r1.1 论文选题的意义\r1.2.1 概述\r保持正文格式。\r'
        doc.Content.Font.Size=12
        backend=WordBackend()
        backend.applications=lambda:([app],[])
        key=backend.list_documents()['documents'][0]['document_id']
        for index,size in [(1,22),(2,16),(3,14)]:
            pr=doc.Paragraphs.Item(index).Range
            target=backend.read_content(key,int(pr.Start),int(pr.End-pr.Start))
            values={'font_name':'黑体','font_size':size}
            with pytest.raises(WordError) as rejected:
                backend.modify_range(key,target['target_ref'],target['text'].replace('\r','\n'),'set_format',values,uuid4().hex,False)
            assert rejected.value.execution_status=='not_applied'
            assert float(pr.Font.Size)==12
            request=uuid4().hex
            result=backend.modify_range(key,target['target_ref'],None,'set_format',values,request,False)
            assert result['font_size']==size
            assert result['font_name_far_east']=='黑体'
            assert backend.modify_range(key,target['target_ref'],None,'set_format',values,request,False)['replayed']
            assert float(doc.Paragraphs.Item(4).Range.Font.Size)==12
            doc.Undo(1)
            assert float(doc.Paragraphs.Item(index).Range.Font.Size)==12
        target=backend.read_content(key,0,9)
        doc.Range(0,1).Text='9'
        with pytest.raises(WordError) as stale:
            backend.modify_range(key,target['target_ref'],None,'set_format',{'font_size':22},uuid4().hex,False)
        assert stale.value.execution_status=='not_applied'
        assert float(doc.Paragraphs.Item(1).Range.Font.Size)==12
        target=backend.read_content(key,0,9)
        backend.modify_range(key,target['target_ref'],None,'apply_style',{'style':str(doc.Styles.Item(-2).NameLocal)},uuid4().hex,False)
        assert int(doc.Paragraphs.Item(1).OutlineLevel)==1
        doc.Undo(1)
        assert not bool(doc.Saved)
    finally:
        app.Quit(0)
        if backend:backend.close()
        pythoncom.CoUninitialize()
