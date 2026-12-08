import json
import sys
import pytest
from mcp import Client, StdioServerParameters
from ycore_word_mcp.server import create_server
from ycore_word_mcp.errors import WordError


class Worker:
    def __init__(self):
        self.calls = []
        self.closed = False

    async def call(self, method, **arguments):
        self.calls.append((method, arguments))
        if arguments.get("document_id") == "missing":
            raise WordError("DOCUMENT_NOT_FOUND", "closed")
        if arguments.get('document_id') == 'stale':
            error=WordError('STALE_TARGET','changed')
            error.execution_status='not_applied'
            raise error
        return {"ok": True, "text": "尚未保存的中文"}

    def close(self):
        self.closed = True


@pytest.mark.asyncio
async def test_tools_validation_errors_and_lifecycle():
    worker = Worker()
    async with Client(create_server(worker)) as client:
        tools = await client.list_tools()
        assert len(tools.tools) == 44
        new_writes={'word_set_page_margins','word_set_paragraph_spacing','word_set_header_footer','word_insert_image','word_update_table_of_contents','word_edit_table_structure','word_merge_table_cells'}
        assert all(not t.annotations.read_only_hint for t in tools.tools if t.name in new_writes)
        for tool_name,args in [
            ('word_set_page_margins',{'document_id':'doc_test','section_ref':'ref','request_id':'r','top_cm':-1}),
            ('word_edit_table_structure',{'document_id':'doc_test','table_ref':'ref','request_id':'r','axis':'row','action':'delete','index':0}),
            ('word_merge_table_cells',{'document_id':'doc_test','table_ref':'ref','request_id':'r','start_row':0,'start_column':1,'end_row':2,'end_column':2}),
        ]:
            previous=len(worker.calls)
            assert (await client.call_tool(tool_name,args)).is_error
            assert len(worker.calls)==previous
        result=await client.call_tool('word_set_page_margins',{'document_id':'doc_test','section_ref':'ref','request_id':'margin','left_cm':2.5})
        assert not result.is_error
        assert worker.calls[-1][0]=='set_page_margins'
        assert worker.calls[-1][1]['left_cm']==2.5
        spacing={'document_id':'doc_test','target_ref':'ref','request_id':'spacing','rule':'double'}
        assert not (await client.call_tool('word_set_paragraph_spacing',spacing)).is_error
        assert worker.calls[-1][1]['expected_text'] is None
        for name, args in [('word_set_format',{'font_name':'黑体','font_size':22}),('word_apply_style',{'style':'标题 1'})]:
            result=await client.call_tool(name,{'document_id':'doc_test','target_ref':'ref','request_id':'format',**args})
            assert not result.is_error
            assert worker.calls[-1][1]['expected_text'] is None
        failed=await client.call_tool('word_set_paragraph_spacing',{**spacing,'document_id':'stale'})
        assert failed.is_error
        assert 'not_applied' in failed.content[0].text
        assert next(t for t in tools.tools if t.name == "word_read_content").annotations.read_only_hint
        assert not next(t for t in tools.tools if t.name == "word_replace_text").annotations.read_only_hint
        result = await client.call_tool("word_read_content", {"document_id":"doc_test"})
        assert not result.is_error
        assert worker.calls[-1] == ("read_content", {"document_id":"doc_test","start":0,"max_chars":10000})
        previous = len(worker.calls)
        result = await client.call_tool("word_read_content", {"document_id":"doc_test","max_chars":-1})
        assert result.is_error
        assert len(worker.calls) == previous
        result = await client.call_tool("word_get_selection", {"document_id":"missing"})
        assert result.is_error
        assert "DOCUMENT_NOT_FOUND" in result.content[0].text
    assert worker.closed


@pytest.mark.asyncio
async def test_real_stdio_startup_and_discovery():
    async with Client(StdioServerParameters(command=sys.executable,args=["-m","ycore_word_mcp"])) as client:
        tools = await client.list_tools()
        assert {"word_list_documents","word_get_document_info","word_get_selection","word_read_content"}.issubset({t.name for t in tools.tools})
