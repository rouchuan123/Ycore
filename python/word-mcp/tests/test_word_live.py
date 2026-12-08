"""Opt in with YCORE_TEST_WORD=1. Creates/closes only its own Word instance."""
import os
import sys
import pytest

pytestmark = pytest.mark.skipif(sys.platform != "win32" or os.getenv("YCORE_TEST_WORD") != "1", reason="opt-in real Word test")


@pytest.mark.asyncio
async def test_independent_stdio_client_reads_and_edits_unsaved_word():
    import json
    from uuid import uuid4
    import pythoncom
    import win32com.client
    import win32process
    from mcp import Client, StdioServerParameters

    pythoncom.CoInitialize()
    app = win32com.client.DispatchEx("Word.Application")
    try:
        app.Visible = False
        doc = app.Documents.Add()
        marker = "独立客户端验证" + uuid4().hex
        doc.Content.Text = marker + "\r选区内容尚未保存。"
        doc.Range(0,len(marker)).Select()
        async with Client(StdioServerParameters(command=sys.executable,args=["-m","ycore_word_mcp"])) as client:
            async def call(name, arguments=None):
                result = await client.call_tool(name,arguments or {})
                assert not result.is_error, result.content
                return result.structured_content or json.loads(result.content[0].text)
            documents = (await call("word_list_documents"))["documents"]
            own_pid = str(win32process.GetWindowThreadProcessId(int(doc.Windows.Item(1).Hwnd))[1])
            own = None
            for row in documents:
                if row['instance_id'] != own_pid:
                    continue
                body = await call("word_read_content",{"document_id":row["document_id"]})
                if marker in body["text"]:
                    own = row
                    break
            assert own is not None and own["path"] is None and not own["saved"]
            key = own["document_id"]
            selected = await call("word_get_selection",{"document_id":key})
            assert selected["text"] == marker
            replacement = "通过独立 MCP 修改"
            await call("word_replace_text",{"document_id":key,"target_ref":selected["target_ref"],
                "expected_text":marker,"text":replacement,"request_id":uuid4().hex,"track_changes":False})
            assert replacement in str(doc.Content.Text)
            assert not bool(doc.Saved)
            doc.Undo(1)
            assert marker in str(doc.Content.Text)
    finally:
        app.Quit(0)
        pythoncom.CoUninitialize()


def test_unsaved_selection_pagination_and_identity(tmp_path):
    import pythoncom
    import win32com.client
    import win32process
    from ycore_word_mcp.word import WordBackend
    pythoncom.CoInitialize()
    app = win32com.client.DispatchEx("Word.Application")
    backend = None
    try:
        app.Visible = False
        doc = app.Documents.Add()
        doc.Content.Text = "尚未保存的第一段。\r第二段内容。"
        doc.Range(0,5).Select()
        backend = WordBackend()
        rows = backend.list_documents()["documents"]
        pid = win32process.GetWindowThreadProcessId(int(doc.Windows.Item(1).Hwnd))[1]
        row = next(r for r in rows if r["instance_id"] == str(pid))
        key = row["document_id"]
        assert row["path"] is None and not row["saved"]
        assert backend.get_selection(key)["text"] == "尚未保存的"
        part = backend.read_content(key,max_chars=5)
        assert part["text"] == "尚未保存的" and part["next_start"] == 5
        doc.Range(doc.Content.End-1,doc.Content.End-1).InsertAfter("实时追加")
        assert "实时追加" in backend.read_content(key)["text"]
        target = backend.find_text(key,"第二段内容")["matches"][0]
        edit = backend.edit_text(key,target["target_ref"],target["text"],"修改后的正文","replace","test-edit",False)
        assert edit["undo_group_created"]
        assert "修改后的正文" in backend.read_content(key)["text"]
        assert not bool(doc.TrackRevisions)
        assert backend.edit_text(key,target["target_ref"],target["text"],"修改后的正文","replace","test-edit",False)["replayed"]
        doc.Undo(1)
        assert "第二段内容" in backend.read_content(key)["text"]
        stale = backend.find_text(key,"第二段内容")["matches"][0]
        doc.Range(stale["start"],stale["end"]).Text = "用户已经修改"
        from ycore_word_mcp.errors import WordError
        with pytest.raises(WordError) as conflict:
            backend.edit_text(key,stale["target_ref"],stale["text"],"不应写入","replace","stale-edit",False)
        assert conflict.value.code == "STALE_TARGET"
        assert conflict.value.execution_status == "not_applied"
        assert backend.list_styles(key)["styles"]
        insert_target = backend.find_text(key,"尚未保存")["matches"][0]
        backend.edit_text(key,insert_target["target_ref"],insert_target["text"],"插入验证","insert_before","insert-test",False)
        assert str(doc.Content.Text).startswith("插入验证")
        delete_target = backend.find_text(key,"插入验证")["matches"][0]
        backend.edit_text(key,delete_target["target_ref"],delete_target["text"],"","delete","delete-test",False)
        assert "插入验证" not in str(doc.Content.Text)
        heading_range = backend.range_data(key,doc.Paragraphs.Item(1).Range)
        heading_style = str(doc.Styles.Item(-2).NameLocal)
        backend.modify_range(key,heading_range["target_ref"],heading_range["text"],"apply_style",
                             {"style":heading_style},"style-test",False)
        assert int(doc.Paragraphs.Item(1).OutlineLevel) == 1
        headings = backend.read_structure(key, outline_level=1)["headings"]
        assert [heading["index"] for heading in headings] == [1]
        exact = backend.find_text(key,"用户已经修改")["matches"][0]
        receipt = backend.edit_text(key,exact["target_ref"],None,"用户已经修改（验证）","replace","snapshot-edit",False)
        assert receipt["execution_status"] == "applied"
        doc.Paragraphs.Item(2).Style = doc.Styles.Item(-4)
        assert any(item["code"]=="HEADING_LEVEL_GAP" for item in backend.check_document(key)["findings"])
        doc.Undo(1)
        doc.Undo(1)
        fmt_target = backend.find_text(key,"尚未保存")["matches"][0]
        backend.modify_range(key,fmt_target["target_ref"],fmt_target["text"],"set_format",
                             {"bold":True,"font_size":16},"format-test",False)
        assert doc.Range(fmt_target["start"],fmt_target["end"]).Font.Bold != 0
        assert doc.Range(fmt_target["start"],fmt_target["end"]).Font.Size == 16
        doc.Undo(1)
        comment_target = backend.find_text(key,"尚未保存")["matches"][0]
        backend.modify_range(key,comment_target["target_ref"],comment_target["text"],"add_comment",
                             {"text":"工具添加批注"},"comment-test",False)
        assert "工具添加批注" in backend.list_comments(key)["comments"][0]["text"]
        doc.Undo(1)
        end = int(doc.Content.End)-1
        caret = backend.range_data(key,doc.Range(end,end))
        backend.modify_range(key,caret["target_ref"],"","insert_table",
                             {"rows":2,"columns":2,"data":[["样本","数值"],["A","12"]]},"table-test",False)
        assert "样本" in backend.read_table(key,1)["cells"][0]["text"]
        doc.Undo(1)
        assert int(doc.Tables.Count) == 0
        anchor = doc.Range(0,5)
        doc.Comments.Add(anchor,"检查批注")
        assert backend.list_comments(key)["comments"][0]["text"].rstrip("\r") == "检查批注"
        doc.TrackRevisions = True
        doc.Range(0,0).InsertBefore("带修订新增")
        doc.TrackRevisions = False
        revision_list = backend.list_revisions(key)
        assert revision_list["total"] >= 1
        revision = revision_list["revisions"][0]
        backend.review_revision(key,revision["revision_ref"],revision["range"]["text"],"reject","reject-test")
        assert "带修订新增" not in str(doc.Content.Text)
        doc.TrackRevisions = True
        doc.Range(0,0).InsertBefore("接受修订验证")
        doc.TrackRevisions = False
        to_accept = backend.list_revisions(key)["revisions"][0]
        backend.review_revision(key,to_accept["revision_ref"],to_accept["range"]["text"],"accept","accept-test")
        assert "接受修订验证" in str(doc.Content.Text)
        assert int(doc.Revisions.Count) == 0
        table = doc.Tables.Add(doc.Range(doc.Content.End-1,doc.Content.End-1),2,2)
        table.Cell(1,1).Range.Text = "实验结果"
        table_result = backend.read_table(key,1)
        assert "实验结果" in table_result["cells"][0]["text"]
        updates = [{"target_ref":cell["target_ref"],"expected_text":cell["text"],"text":f"更新{index}"}
                   for index,cell in enumerate(table_result["cells"][:2])]
        result = backend.update_table_cells(key,updates,"cells-test",False)
        assert result["updated_cells"] == 2
        assert str(table.Cell(1,1).Range.Text).startswith("更新0")
        assert str(table.Cell(1,2).Range.Text).startswith("更新1")
        doc.Undo(1)
        assert str(table.Cell(1,1).Range.Text).startswith("实验结果")
        cells = backend.read_table(key,1)["cells"][:2]
        stale_updates = [{"target_ref":cell["target_ref"],"expected_text":cell["text"],"text":"不应应用"} for cell in cells]
        table.Cell(1,2).Range.Text = "用户修改"
        with pytest.raises(WordError) as cell_conflict:
            backend.update_table_cells(key,stale_updates,"cells-stale",False)
        assert cell_conflict.value.code == "STALE_TARGET"
        assert str(table.Cell(1,1).Range.Text).startswith("实验结果")
        checks = backend.check_document(key)
        assert checks["comment_count"] == 1
        assert checks["visual_layout_checked"] is False
        pdf = tmp_path / "live-export.pdf"
        backend.save_or_export(key,"export_pdf",str(pdf),False,"pdf-test")
        assert pdf.read_bytes().startswith(b"%PDF-")
        assert not str(doc.Path)
        saved = tmp_path / "live-document.docx"
        backend.save_or_export(key,"save",str(saved),False,"save-test")
        assert saved.exists() and bool(doc.Saved)
        assert backend.get_document_info(key)["path"] == str(saved)
        other = app.Documents.Add()
        assert backend.get_document_info(key)["document_id"] == key
        from ycore_word_mcp.errors import WordError
        with pytest.raises(WordError) as error:
            backend.get_selection(key)
        assert error.value.code == "SELECTION_IN_OTHER_DOCUMENT"
        doc.Close(0)
        with pytest.raises(WordError):
            backend.get_document_info(key)
    finally:
        app.Quit(0)
        if backend:
            backend.close()
        pythoncom.CoUninitialize()
