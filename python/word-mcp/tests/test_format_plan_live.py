import os
import sys
from contextlib import suppress
from uuid import uuid4

import pytest

from ycore_word_mcp.errors import WordError

pytestmark = pytest.mark.skipif(sys.platform != "win32" or os.getenv("YCORE_TEST_WORD") != "1", reason="opt-in real Word test")


def test_working_copy_and_format_plan_preserve_live_source(tmp_path):
    import pythoncom
    import win32com.client
    from ycore_word_mcp.word import WordBackend

    pythoncom.CoInitialize()
    app = win32com.client.DispatchEx("Word.Application")
    backend = None
    try:
        source = app.Documents.Add()
        marker = "unsaved fixture " + uuid4().hex
        source.Content.Text = marker + "\rSecond paragraph.\r"
        source.Content.Font.Size = 11
        source.Sections.Item(1).Headers.Item(1).Range.Text = "Header stays"
        source.Range(0, len(marker)).Select()
        backend = WordBackend()
        row = next(row for row in backend.list_documents()["documents"]
                   if row["name"] == str(source.Name) and not row["path"]
                   and marker in backend.read_content(row["document_id"])["text"])
        original = row["document_id"]
        group = {"label": "正文", "properties": {"font_size": 12, "line_rule": "exactly", "line_pt": 20}}
        pages = [{"label":"页面", "properties":{"width_mm":210,"height_mm":297,"top_mm":30,"gutter_mm":10,"header_mm":16}}]
        review = backend.audit_format(original, [group], pages)
        assert review["manual_count"] == 1
        top_before = float(source.PageSetup.TopMargin)
        revisions = int(source.Revisions.Count)
        reviewed = backend.apply_format_plan(original, review["plan_ref"], uuid4().hex)
        assert reviewed["paragraphs"] == 2 and reviewed["sections"] == 0
        assert float(source.PageSetup.TopMargin) == top_before
        assert int(source.Revisions.Count) > revisions

        workspace = tmp_path / uuid4().hex
        workspace.mkdir()
        ident = backend.open_working_copy(original, str(workspace))["document_id"]
        assert backend.get_selection(ident)["text"] == marker
        assert ident not in {doc["document_id"] for doc in backend.list_documents()["documents"]}
        assert backend.document(ident).Sections.Item(1).Headers.Item(1).Range.Text.strip() == "Header stays"
        direct = backend.audit_format(ident, [{**group, "properties":{"font_size":14}}], pages, False)
        copied = backend.apply_format_plan(ident, direct["plan_ref"], uuid4().hex, False)
        assert copied["paragraphs"] == 2 and copied["sections"] == 1
        assert float(source.Content.Font.Size) == 12
        assert float(source.PageSetup.TopMargin) == top_before
        assert not source.Saved and not source.Path
        footer = backend.read_page_numbers(ident)
        assert footer["editable"] and not footer["field_codes"]
        result = backend.set_page_numbers(ident,footer["page_number_ref"],uuid4().hex,
                                          "roman_lower",True,1,"Times New Roman",9,"center",False)
        assert result["number_style"] == 2 and result["alignment"] == 1
        assert not source.Sections.Item(1).Footers.Item(1).Range.Fields.Count
        backend.finish_working_copy(ident, True)
        assert marker in source.Content.Text and not source.Saved and not source.Path
        reopened_app = win32com.client.DispatchEx("Word.Application")
        result = reopened_app.Documents.Open(str(workspace / "result.docx"), AddToRecentFiles=False)
        try:
            assert marker in result.Content.Text
            assert float(result.Content.Paragraphs.Item(1).Range.Font.Size) == 14
            assert round(float(result.PageSetup.TopMargin) * 25.4 / 72) == 30
        finally:
            reopened_app.Quit(0)
        assert not (workspace / "snapshot.xml").exists()
    finally:
        if backend is not None:
            backend.close()
        with suppress(pythoncom.com_error, AttributeError):
            app.Quit(0)
        pythoncom.CoUninitialize()


def test_format_plan_rejects_target_change_before_writing():
    import pythoncom
    import win32com.client
    from ycore_word_mcp.word import WordBackend

    pythoncom.CoInitialize()
    app = win32com.client.DispatchEx("Word.Application")
    backend = None
    try:
        doc = app.Documents.Add()
        marker = "snapshot original " + uuid4().hex
        doc.Content.Text = marker
        doc.Content.Font.Size = 11
        backend = WordBackend()
        row = next(row for row in backend.list_documents()["documents"]
                   if row["name"] == str(doc.Name) and not row["path"]
                   and marker in backend.read_content(row["document_id"])["text"])
        ident = row["document_id"]
        audit = backend.audit_format(ident, [{"label":"test","properties":{"font_size":18}}], [])
        doc.Range(0, 0).InsertBefore("changed ")
        with pytest.raises(WordError) as caught:
            backend.apply_format_plan(ident,audit["plan_ref"],uuid4().hex)
        assert caught.value.code == "STALE_TARGET"
        assert caught.value.execution_status == "not_applied"
        assert float(doc.Content.Font.Size) == 11
    finally:
        if backend is not None:
            backend.close()
        with suppress(pythoncom.com_error, AttributeError):
            app.Quit(0)
        pythoncom.CoUninitialize()
