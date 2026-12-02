import os
import sys
from uuid import uuid4
import pytest

pytestmark=pytest.mark.skipif(sys.platform!='win32' or os.getenv('YCORE_TEST_WORD')!='1',reason='opt-in real Word test')


def test_structure_batch_revisions_conflict_and_search():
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
        doc.Content.Text='第一章 实验方法\r'+''.join(f'这是第{i}段光学实验正文，保持原始文字。\r' for i in range(105))
        doc.Content.Font.Size=12
        doc.Paragraphs.Item(1).Range.Style=doc.Styles.Item(-2)
        backend=WordBackend();backend.applications=lambda:([app],[])
        key=backend.list_documents()['documents'][0]['document_id']
        original=str(doc.Content.Text)
        structure=backend.read_structure(key)
        assert 'text' not in structure['paragraphs'][0]
        assert structure['paragraphs'][0]['kind']=='heading'
        assert structure['next_start']==101
        batch=backend.prepare_format_batch(key,list(range(2,102)),{'rule':'double'})
        result=backend.apply_format_batch(key,batch['batch_ref'],uuid4().hex,True)
        assert result['count']==100 and all(x['status']=='verified' for x in result['results'])
        assert int(doc.Revisions.Count)>0 and str(doc.Content.Text)==original
        assert int(doc.Paragraphs.Item(102).Format.LineSpacingRule)!=2
        doc.Revisions.RejectAll()
        assert int(doc.Paragraphs.Item(2).Format.LineSpacingRule)!=2
        batch=backend.prepare_format_batch(key,[2],{'font_size':16})
        doc.Paragraphs.Item(3).Range.Font.Size=14
        with pytest.raises(WordError) as stale: backend.apply_format_batch(key,batch['batch_ref'],uuid4().hex,True)
        assert stale.value.execution_status=='not_applied'
        assert float(doc.Paragraphs.Item(2).Range.Font.Size)==12
        search=backend.search_content(key,'光学实验')
        assert len(search['matches'])==8 and search['next_offset']==8
        assert search['fingerprint']!=structure['fingerprint']
        doc.Paragraphs.Item(2).Range.Text='新内容\r'
        assert backend.search_content(key,'新内容',exact=True)['total_matches']==1
        table=doc.Tables.Add(doc.Range(doc.Content.End-1,doc.Content.End-1),2,2)
        table.Cell(1,1).Range.Text='表格内容'
        rows=backend.read_structure(key,start_paragraph=101)['paragraphs']
        cell=next(r for r in rows if r['in_table'])
        with pytest.raises(WordError):backend.prepare_format_batch(key,[cell['index']],{'rule':'double'})
    finally:
        app.Quit(0)
        if backend:backend.close()
        pythoncom.CoUninitialize()


def test_wps_retrieval_fallback_duplicate_sections_restart_and_nested_table():
    import pythoncom
    import win32com.client
    from ycore_word_mcp.word import WordBackend
    from ycore_word_mcp.errors import WordError
    pythoncom.CoInitialize()
    app=win32com.client.DispatchEx('Word.Application');backend=None;restarted=None
    try:
        app.Visible=False
        doc=app.Documents.Add()
        doc.Content.Text='实验方法\r仪器采用激光器。\r重复段落\r实验方法\r重复段落\r手工标题\r'
        doc.Content.Style=doc.Styles.Item(-1)
        for i in [1,4]:doc.Paragraphs.Item(i).Range.Style=doc.Styles.Item(-2)
        doc.Paragraphs.Item(6).Range.Font.Bold=True
        backend=WordBackend();backend.applications=lambda:([app],[])
        key=backend.list_documents()['documents'][0]['document_id']
        structure=backend.read_structure(key)
        assert structure['paragraphs'][5]['kind']=='candidate'
        miss=backend.search_content(key,'镭射光源')
        assert miss['total_matches']==0 and miss['no_match_is_not_absence']
        assert '激光器' in backend.read_content(key)['text']  # live scan fallback
        hits=backend.search_content(key,'重复段落',exact=True)['matches']
        assert len(hits)==2 and hits[0]['start']!=hits[1]['start']
        assert backend.read_section(key,1)['section_end']==structure['paragraphs'][3]['start']
        assert backend.read_section(key,4)['start']==structure['paragraphs'][3]['start']
        prepared=backend.prepare_format_batch(key,[2],{'font_size':14})
        doc.Paragraphs.Item(2).Range.Font.Size=15
        assert backend.read_structure(key)['fingerprint']!=structure['fingerprint']
        with pytest.raises(WordError):backend.apply_format_batch(key,prepared['batch_ref'],uuid4().hex,True)
        snapshot=backend.read_structure(key)
        doc.Paragraphs.Item(1).Range.InsertBefore('外部插入\r')
        with pytest.raises(WordError):backend.prepare_format_batch(key,[2],{'font_size':14},expected_fingerprint=snapshot['fingerprint'])
        restarted=WordBackend();restarted.applications=lambda:([app],[])
        newkey=restarted.list_documents()['documents'][0]['document_id']
        with pytest.raises(WordError):restarted.inspect_format_batch(newkey,prepared['batch_ref'])
        outer=doc.Tables.Add(doc.Range(doc.Content.End-1,doc.Content.End-1),2,2)
        cell=outer.Cell(1,1).Range;cell.End=cell.End-1
        nested=doc.Tables.Add(cell,2,2)
        nested.Cell(1,1).Range.Text='嵌套表格'
        rows=restarted.read_structure(newkey)['paragraphs']
        assert any(r['in_table'] for r in rows)
        table_row=next(r for r in rows if r['in_table'])
        with pytest.raises(WordError):restarted.prepare_format_batch(newkey,[table_row['index']],{'rule':'double'})
    finally:
        app.Quit(0)
        if backend:backend.close()
        if restarted:restarted.close()
        pythoncom.CoUninitialize()
