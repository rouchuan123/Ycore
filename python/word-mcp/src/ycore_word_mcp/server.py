import json
from contextlib import asynccontextmanager
from typing import Annotated, Literal
from pydantic import Field, BaseModel, ConfigDict
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from . import __version__
from .errors import WordError
from .executor import WordExecutor
from .word import WordBackend

DocId = Annotated[str,Field(min_length=1,max_length=80)]
Limit = Annotated[int,Field(ge=1,le=20000)]
Position = Annotated[int,Field(ge=0)]
Text = Annotated[str,Field(max_length=50000)]


class CellUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_ref: DocId
    expected_text: Text
    text: Text


def create_server(worker=None):
    worker = worker or WordExecutor(WordBackend)
    @asynccontextmanager
    async def lifespan(_):
        try:
            yield {}
        finally:
            worker.close()
    server = MCPServer("YCore Word",version=__version__,lifespan=lifespan,
        instructions="Operate on live Microsoft Word documents. List documents first. IDs and target references expire on server restart. Reads include unsaved edits. Coordinates are Word positions, not Python string indices. Body reads exclude headers and footnotes. Multiple reads are not an immutable snapshot.")
    read = ToolAnnotations(readOnlyHint=True,destructiveHint=False,idempotentHint=True,openWorldHint=False)
    write = ToolAnnotations(readOnlyHint=False,destructiveHint=True,idempotentHint=False,openWorldHint=False)
    async def invoke(method,**kwargs):
        try:
            return await worker.call(method,**kwargs)
        except WordError as error:
            raise ToolError(json.dumps({"ok":False,"error":{"code":error.code,"message":str(error)}},ensure_ascii=False)) from error

    @server.tool(annotations=read)
    async def word_list_documents() -> dict:
        """List open Word documents, including unsaved ones. Does not start Word."""
        return await invoke("list_documents")

    @server.tool(annotations=read)
    async def word_get_document_info(document_id:DocId) -> dict:
        """Read status and body bounds without activating or saving the document."""
        return await invoke("get_document_info",document_id=document_id)

    @server.tool(annotations=read)
    async def word_get_selection(document_id:DocId,max_chars:Limit=10000) -> dict:
        """Read current selection, including unsaved text, without changing it. Fails if another document owns the selection."""
        return await invoke("get_selection",document_id=document_id,max_chars=max_chars)

    @server.tool(annotations=read)
    async def word_read_content(document_id:DocId,start:Position=0,max_chars:Limit=10000) -> dict:
        """Read live body text. Follow next_start to paginate. Preserves Word CR and table-cell markers."""
        return await invoke("read_content",document_id=document_id,start=start,max_chars=max_chars)

    @server.tool(annotations=read)
    async def word_find_text(document_id:DocId,text:Annotated[str,Field(min_length=1,max_length=2000)],match_case:bool=False,limit:Annotated[int,Field(ge=1,le=100)]=30) -> dict:
        """Find literal text in the live main body. Returns exact target references for edits, including ambiguous matches."""
        return await invoke("find_text",document_id=document_id,text=text,match_case=match_case,limit=limit)

    @server.tool(annotations=write)
    async def word_replace_text(document_id:DocId,target_ref:DocId,expected_text:Text,text:Text,request_id:DocId,track_changes:bool=True) -> dict:
        """Replace a previously read target with supplied text. Requires exact original text. A unique request_id has a persistent receipt preventing duplicate application. One Word undo group; does not save."""
        return await invoke("edit_text",document_id=document_id,target_ref=target_ref,expected_text=expected_text,text=text,operation="replace",request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_insert_text(document_id:DocId,target_ref:DocId,expected_text:Text,text:Text,request_id:DocId,after:bool=True,track_changes:bool=True) -> dict:
        """Insert supplied text before/after an exact previously read range or caret. Does not save. Use a new request_id for each new operation."""
        return await invoke("edit_text",document_id=document_id,target_ref=target_ref,expected_text=expected_text,text=text,operation="insert_after" if after else "insert_before",request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_delete_range(document_id:DocId,target_ref:DocId,expected_text:Text,request_id:DocId,track_changes:bool=True) -> dict:
        """Delete an exact previously read range with original-text verification and a Word undo group. Does not save."""
        return await invoke("edit_text",document_id=document_id,target_ref=target_ref,expected_text=expected_text,text="",operation="delete",request_id=request_id,track_changes=track_changes)
    @server.tool(annotations=read)
    async def word_list_styles(document_id:DocId) -> dict:
        """List actual style names in the live document, including localized names."""
        return await invoke("list_styles",document_id=document_id)

    @server.tool(annotations=read)
    async def word_read_table(document_id:DocId,table_index:Annotated[int,Field(ge=1)],start_row:Annotated[int,Field(ge=1)]=1,max_rows:Annotated[int,Field(ge=1,le=100)]=30) -> dict:
        """Read a main-body table by one-based index, including merged cell coordinates and live targets."""
        return await invoke("read_table",document_id=document_id,table_index=table_index,start_row=start_row,max_rows=max_rows)

    @server.tool(annotations=read)
    async def word_list_comments(document_id:DocId,start:Annotated[int,Field(ge=1)]=1,limit:Annotated[int,Field(ge=1,le=100)]=50) -> dict:
        """Read document comments and their anchored text. Follow next_start to paginate."""
        return await invoke("list_comments",document_id=document_id,start=start,limit=limit)

    @server.tool(annotations=read)
    async def word_list_revisions(document_id:DocId,start:Annotated[int,Field(ge=1)]=1,limit:Annotated[int,Field(ge=1,le=100)]=50) -> dict:
        """Read tracked revisions and affected ranges. Indexes are a live snapshot, not stable identities."""
        return await invoke("list_revisions",document_id=document_id,start=start,limit=limit)

    @server.tool(annotations=read)
    async def word_check_document(document_id:DocId) -> dict:
        """Check main-body heading level gaps and report comment/revision counts. Does not perform visual or scientific-content review."""
        return await invoke("check_document",document_id=document_id)

    @server.tool(annotations=write)
    async def word_apply_style(document_id:DocId,target_ref:DocId,expected_text:Text,style:Annotated[str,Field(min_length=1,max_length=255)],request_id:DocId,track_changes:bool=True) -> dict:
        """Apply an existing localized Word style to an exact range. Paragraph styles affect containing paragraphs."""
        return await invoke("modify_range",document_id=document_id,target_ref=target_ref,expected_text=expected_text,operation="apply_style",values={"style":style},request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_set_format(document_id:DocId,target_ref:DocId,expected_text:Text,request_id:DocId,bold:bool|None=None,italic:bool|None=None,font_size:Annotated[float,Field(ge=1,le=1638)]|None=None,font_name:Annotated[str,Field(min_length=1,max_length=100)]|None=None,alignment:Literal["left","center","right","justify"]|None=None,track_changes:bool=True) -> dict:
        """Set explicit font/paragraph properties. Omitted properties stay unchanged. Alignment affects containing paragraphs."""
        values={"bold":bold,"italic":italic,"font_size":font_size,"font_name":font_name,"alignment":alignment}
        if all(value is None for value in values.values()):
            raise ToolError('至少提供一种格式属性。')
        return await invoke("modify_range",document_id=document_id,target_ref=target_ref,expected_text=expected_text,operation="set_format",values=values,request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_add_comment(document_id:DocId,target_ref:DocId,expected_text:Text,text:Annotated[str,Field(min_length=1,max_length=10000)],request_id:DocId) -> dict:
        """Add a comment anchored to an exact previously read target, without saving."""
        return await invoke("modify_range",document_id=document_id,target_ref=target_ref,expected_text=expected_text,operation="add_comment",values={"text":text},request_id=request_id,track_changes=True)

    @server.tool(annotations=write)
    async def word_insert_table(document_id:DocId,target_ref:DocId,expected_text:Text,rows:Annotated[int,Field(ge=1,le=100)],columns:Annotated[int,Field(ge=1,le=30)],request_id:DocId,data:list[list[str]]|None=None,track_changes:bool=True) -> dict:
        """Insert a table at a previously read collapsed caret outside a table. Optional cell data must fit declared dimensions."""
        if data and (len(data)>rows or any(len(row)>columns for row in data) or sum(len(text) for row in data for text in row)>50000):
            raise ToolError('表格内容超出声明的尺寸或文字限制。')
        return await invoke("modify_range",document_id=document_id,target_ref=target_ref,expected_text=expected_text,operation="insert_table",values={"rows":rows,"columns":columns,"data":data},request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_review_revisions(document_id:DocId,revision_ref:DocId,expected_text:Text,action:Literal["accept","reject"],request_id:DocId) -> dict:
        """Accept or reject one previously read revision, verifying its original text and live identity. Does not save."""
        return await invoke("review_revision",document_id=document_id,revision_ref=revision_ref,expected_text=expected_text,action=action,request_id=request_id)

    @server.tool(annotations=write)
    async def word_save_document(document_id:DocId,request_id:DocId,output_path:Annotated[str,Field(min_length=1,max_length=1000)]|None=None,overwrite:bool=False) -> dict:
        """Explicitly save the live document. New unnamed documents require an absolute DOCX path. Existing destination overwrite requires overwrite=true. Saving is not undoable."""
        return await invoke("save_or_export",document_id=document_id,operation="save",output_path=output_path,overwrite=overwrite,request_id=request_id)

    @server.tool(annotations=write)
    async def word_export_pdf(document_id:DocId,output_path:Annotated[str,Field(min_length=1,max_length=1000)],request_id:DocId,overwrite:bool=False) -> dict:
        """Export the live document, including unsaved content, to an absolute PDF path. Does not save the source document. Output overwrite must be explicit."""
        return await invoke("save_or_export",document_id=document_id,operation="export_pdf",output_path=output_path,overwrite=overwrite,request_id=request_id)

    @server.tool(annotations=write)
    async def word_update_table_cells(document_id:DocId,updates:Annotated[list[CellUpdate],Field(min_length=1,max_length=100)],request_id:DocId,track_changes:bool=True) -> dict:
        """Update complete table-cell targets obtained from word_read_table. Validate every original before any write; group edits for one undo. Runtime failure may partially apply."""
        return await invoke("update_table_cells",document_id=document_id,updates=[item.model_dump() for item in updates],request_id=request_id,track_changes=track_changes)

    return server


def main():
    # MCP clients decode diagnostic pipes as UTF-8, including on Windows.
    import sys
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")
    create_server().run(transport="stdio")
