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
        return {"ok": True, "text": "尚未保存的中文"}

    def close(self):
        self.closed = True


@pytest.mark.asyncio
async def test_tools_validation_errors_and_lifecycle():
    worker = Worker()
    async with Client(create_server(worker)) as client:
        tools = await client.list_tools()
        assert len(tools.tools) == 21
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
