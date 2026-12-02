import os,sys
from uuid import uuid4
import pytest
pytestmark=pytest.mark.skipif(sys.platform!='win32' or os.getenv('YCORE_TEST_WORD')!='1',reason='real Word opt-in')
def test_accept_reject_font_spacing_margins_and_direct():
    import pythoncom,win32com.client
    from ycore_word_mcp.word import WordBackend
    pythoncom.CoInitialize();app=win32com.client.DispatchEx('Word.Application');b=None
    try:
        app.Visible=False;d=app.Documents.Add();d.Content.Text='标题\r正文保持原样。\r'
        d.Content.Font.Size=12;d.Content.ParagraphFormat.LineSpacingRule=0
        d.TrackRevisions=False;d.TrackFormatting=False
        b=WordBackend();b.applications=lambda:([app],[]);key=b.list_documents()['documents'][0]['document_id']
        def font(track):
            t=b.read_content(key,0,3)
            b.modify_range(key,t['target_ref'],None,'set_format',{'font_name':'黑体','font_size':22},uuid4().hex,track)
        font(True);assert d.Revisions.Count>0;d.Revisions.RejectAll();assert d.Paragraphs.Item(1).Range.Font.Size==12
        font(True);assert d.Revisions.Count>0;d.Revisions.AcceptAll();assert d.Paragraphs.Item(1).Range.Font.Size==22
        t=b.read_content(key,3,9);b.set_paragraph_spacing(key,t['target_ref'],request_id=uuid4().hex,rule='double',track_changes=True)
        assert d.Revisions.Count>0;d.Revisions.RejectAll();assert d.Paragraphs.Item(2).Format.LineSpacingRule==0
        old=d.PageSetup.TopMargin;p=b.read_page_layout(key)['sections'][0]
        from ycore_word_mcp.errors import WordError
        with pytest.raises(WordError):b.set_page_margins(key,p['section_ref'],uuid4().hex,top_cm=2,track_changes=True)
        assert d.PageSetup.TopMargin==pytest.approx(old,abs=.1)
        d.TrackRevisions=True;d.TrackFormatting=False
        font(False);assert d.Revisions.Count==0;assert d.TrackRevisions;assert not d.TrackFormatting
    finally:
        app.Quit(0)
        if b:b.close()
        pythoncom.CoUninitialize()
