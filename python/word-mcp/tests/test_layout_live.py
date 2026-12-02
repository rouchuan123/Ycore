import os
import sys
from uuid import uuid4
import pytest

pytestmark = pytest.mark.skipif(sys.platform != 'win32' or os.getenv('YCORE_TEST_WORD') != '1', reason='opt-in real Word test')


def test_layout_on_own_word_instance(tmp_path):
    import pythoncom
    import win32com.client
    from ycore_word_mcp.word import WordBackend
    from ycore_word_mcp.errors import WordError
    pythoncom.CoInitialize()
    app = win32com.client.DispatchEx('Word.Application')
    backend = None
    try:
        app.Visible = False
        doc = app.Documents.Add()
        doc.Content.Text = 'Chapter One\rParagraph text\rChapter Two\rMore text\r'
        doc.Paragraphs.Item(1).Style = doc.Styles.Item(-2)
        doc.Paragraphs.Item(3).Style = doc.Styles.Item(-2)
        backend = WordBackend()
        # Restrict discovery to our own instance: never read user documents.
        backend.applications = lambda: ([app], [])
        key = backend.list_documents()['documents'][0]['document_id']
        def rid(): return uuid4().hex
        page = backend.read_page_layout(key)['sections'][0]
        operation = rid()
        backend.set_page_margins(key, page['section_ref'], operation, top_cm=2, bottom_cm=2, left_cm=2.5, right_cm=2.5)
        assert float(doc.PageSetup.TopMargin) == pytest.approx(2 * 72 / 2.54, abs=.1)
        assert backend.set_page_margins(key, page['section_ref'], operation, top_cm=2, bottom_cm=2, left_cm=2.5, right_cm=2.5)['replayed']
        doc.Undo(1)
        stale = backend.read_page_layout(key)['sections'][0]
        doc.PageSetup.TopMargin += 2
        with pytest.raises(WordError, match='改变'):
            backend.set_page_margins(key, stale['section_ref'], rid(), top_cm=2)
        target = backend.find_text(key, 'Paragraph text')['matches'][0]
        backend.set_paragraph_spacing(key, target['target_ref'], target['text'], rid(), 'multiple', 1.25, 6, 8)
        fmt = doc.Paragraphs.Item(2).Format
        assert int(fmt.LineSpacingRule) == 5
        assert float(fmt.LineSpacing) == pytest.approx(15, abs=.1)
        assert float(fmt.SpaceAfter) == 8
        doc.Undo(1)
        full = backend.read_content(key)
        assert full['paragraphs'][0]['start'] == 0
        assert full['paragraphs'][0]['end'] == int(doc.Paragraphs.Item(1).Range.End)
        receipt = backend.set_paragraph_spacing(key, full['target_ref'], request_id=rid(), rule='double')
        assert receipt['line_spacing_rule'] == 2
        assert all(int(p.Format.LineSpacingRule) == 2 for p in doc.Paragraphs)
        assert all(p['line_spacing_rule'] == 2 for p in backend.read_content(key)['paragraphs'])
        doc.Undo(1)
        stale_spacing = backend.read_content(key)
        doc.Paragraphs.Item(2).Range.InsertBefore('Changed ')
        with pytest.raises(WordError) as rejected:
            backend.set_paragraph_spacing(key, stale_spacing['target_ref'], request_id=rid(), rule='double')
        assert rejected.value.execution_status == 'not_applied'
        doc.Undo(1)
        for kind in ['header', 'footer']:
            header = backend.read_header_footer(key, kind=kind)
            backend.set_header_footer(key, header['header_footer_ref'], header['text'], 'Test '+kind, rid(), 'center')
            assert 'Test '+kind in backend.read_header_footer(key, kind=kind)['text']
        first = backend.read_header_footer(key, variant='first_page')
        backend.set_header_footer(key, first['header_footer_ref'], first['text'], 'First page', rid())
        assert bool(doc.PageSetup.DifferentFirstPageHeaderFooter)
        footer = doc.Sections.Item(1).Footers.Item(1)
        footer.Range.Fields.Add(footer.Range, 33)
        protected = backend.read_header_footer(key, kind='footer')
        with pytest.raises(WordError, match='包含域'):
            backend.set_header_footer(key, protected['header_footer_ref'], protected['text'], 'must not erase page', rid())
        # A minimal valid BMP uses only standard-library image construction.
        import struct
        image = tmp_path / 'test.bmp'
        pixels = b'\x00\x00\xff\x00' * 2
        image.write_bytes(b'BM'+struct.pack('<IHHI',54+len(pixels),0,0,54)+struct.pack('<IiiHHIIiiII',40,1,2,1,24,0,len(pixels),2835,2835,0,0)+pixels)
        caret = backend.range_data(key,doc.Range(doc.Content.End-1,doc.Content.End-1))
        backend.insert_image(key,caret['target_ref'],'',str(image),rid(),width_cm=2,alt_text='test image')
        assert int(doc.InlineShapes.Count) == 1
        assert float(doc.InlineShapes.Item(1).Width) == pytest.approx(2*72/2.54,abs=1)
        assert str(doc.InlineShapes.Item(1).AlternativeText) == 'test image'
        doc.Undo(1)
        assert int(doc.InlineShapes.Count) == 0
        doc.Paragraphs.Item(1).Style = doc.Styles.Item(-2)
        doc.Paragraphs.Item(3).Style = doc.Styles.Item(-2)
        toc = doc.TablesOfContents.Add(Range=doc.Range(doc.Content.End-1,doc.Content.End-1),UseHeadingStyles=True,UpperHeadingLevel=1,LowerHeadingLevel=3)
        toc_ref = backend.list_tocs(key)['tables_of_contents'][0]['toc_ref']
        backend.update_toc(key,toc_ref,rid())
        assert 'Chapter One' in str(toc.Range.Text)
        toc_ref = backend.list_tocs(key)['tables_of_contents'][0]['toc_ref']
        backend.update_toc(key,toc_ref,rid(),True)
        table = doc.Tables.Add(doc.Range(doc.Content.End-1,doc.Content.End-1),3,3)
        for r in range(1,4):
            for c in range(1,4): table.Cell(r,c).Range.Text=f'{r},{c}'
        def table_ref(): return backend.read_table(key,1)['table_ref']
        ref = table_ref()
        table.Cell(1,1).Range.Text = 'user edit'
        with pytest.raises(WordError, match='改变'):
            backend.edit_table_structure(key,ref,'row','delete',1,1,rid())
        for axis in ['row','column']:
            collection = table.Rows if axis=='row' else table.Columns
            backend.edit_table_structure(key,table_ref(),axis,'insert',2,2,rid())
            assert int((doc.Tables.Item(1).Rows if axis=='row' else doc.Tables.Item(1).Columns).Count)==5
            backend.edit_table_structure(key,table_ref(),axis,'delete',2,2,rid())
            assert int((doc.Tables.Item(1).Rows if axis=='row' else doc.Tables.Item(1).Columns).Count)==3
            backend.edit_table_structure(key,table_ref(),axis,'insert',4,1,rid())
            assert int((doc.Tables.Item(1).Rows if axis=='row' else doc.Tables.Item(1).Columns).Count)==4
            doc.Undo(1)
            assert int((doc.Tables.Item(1).Rows if axis=='row' else doc.Tables.Item(1).Columns).Count)==3
        with pytest.raises(WordError, match='不能删除'):
            backend.edit_table_structure(key,table_ref(),'row','delete',1,3,rid())
        backend.merge_table_cells(key,table_ref(),1,1,2,2,rid())
        table = doc.Tables.Item(1)
        assert 'user edit' in str(table.Cell(1,1).Range.Text)
        assert '2,2' in str(table.Cell(1,1).Range.Text)
        with pytest.raises(WordError, match='规则表格'):
            backend.edit_table_structure(key,table_ref(),'column','insert',1,1,rid())
        doc.Undo(1)
        assert len(list(doc.Tables.Item(1).Range.Cells))==9
        # Section linking must never silently change previous sections.
        second = app.Documents.Add()
        second.Content.Text = 'First section\rSecond section\r'
        second.Range(14,14).InsertBreak(2)
        second_key = next(r['document_id'] for r in backend.list_documents()['documents'] if r['name']==str(second.Name))
        second.Sections.Item(1).Headers.Item(1).Range.Text = 'Shared header'
        first_header = backend.read_header_footer(second_key)
        assert first_header['following_section_linked']
        with pytest.raises(WordError, match='后续节'):
            backend.set_header_footer(second_key,first_header['header_footer_ref'],first_header['text'],'Changed',rid())
        assert 'Shared header' in str(second.Sections.Item(1).Headers.Item(1).Range.Text)
        backend.set_header_footer(second_key,first_header['header_footer_ref'],first_header['text'],'Changed',rid(),affect_linked_sections=True)
        assert 'Changed' in str(second.Sections.Item(2).Headers.Item(1).Range.Text)
        second_header = backend.read_header_footer(second_key,section_index=2)
        backend.set_header_footer(second_key,second_header['header_footer_ref'],second_header['text'],'Only second',rid())
        assert 'Changed' in str(second.Sections.Item(1).Headers.Item(1).Range.Text)
        assert 'Only second' in str(second.Sections.Item(2).Headers.Item(1).Range.Text)
        even = backend.read_header_footer(second_key,section_index=2,kind='footer',variant='even_pages')
        backend.set_header_footer(second_key,even['header_footer_ref'],even['text'],'Even footer',rid())
        assert bool(second.Sections.Item(2).PageSetup.OddAndEvenPagesHeaderFooter)
        header_range = second.Sections.Item(2).Headers.Item(1).Range
        second.Tables.Add(header_range, 1, 2)
        protected_table = backend.read_header_footer(second_key, section_index=2)
        assert protected_table['tables'] == 1
        with pytest.raises(WordError, match='表格'):
            backend.set_header_footer(second_key, protected_table['header_footer_ref'], protected_table['text'], 'must not erase table', rid())
        assert not bool(doc.Saved)
        assert not bool(doc.TrackRevisions)
    finally:
        app.Quit(0)
        if backend: backend.close()
        pythoncom.CoUninitialize()
