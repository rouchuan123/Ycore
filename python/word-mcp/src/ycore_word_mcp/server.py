import json
import asyncio
import os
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
from .requirements import extract_requirements

DocId = Annotated[str,Field(min_length=1,max_length=80)]
Limit = Annotated[int,Field(ge=1,le=20000)]
Position = Annotated[int,Field(ge=0)]
Text = Annotated[str,Field(max_length=50000)]


class CellUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_ref: DocId
    expected_text: Text
    text: Text


class FormatGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: Annotated[str, Field(min_length=1,max_length=120)]
    properties: dict
    start: Annotated[int, Field(ge=1)] | None = None
    end: Annotated[int, Field(ge=1)] | None = None
    outline_level: Annotated[int, Field(ge=1,le=10)] | None = None
    style: Annotated[str, Field(min_length=1,max_length=255)] | None = None
    paragraph_indices: Annotated[list[Annotated[int,Field(ge=1)]],Field(min_length=1,max_length=2000)] | None = None


class PageGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: Annotated[str, Field(min_length=1,max_length=120)]
    properties: dict
    section: Annotated[int, Field(ge=1)] | None = None


def create_server(worker=None, *, workbench=False):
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
            details = {"code":error.code,"message":str(error)}
            if hasattr(error, 'results'):
                details['results'] = error.results
            if getattr(error, 'execution_status', None) == 'not_applied':
                details['execution_status'] = 'not_applied'
            raise ToolError(json.dumps({"ok":False,"error":details},ensure_ascii=False)) from error

    if workbench:
        @server.tool(annotations=read)
        async def workbench_read_requirements(kind:Literal["docx","txt","md"],encoded:Annotated[str,Field(min_length=1,max_length=5592408)]) -> dict:
            """Extract text from a formatting requirements upload without opening it in Office."""
            try:
                return await asyncio.to_thread(extract_requirements, kind, encoded)
            except WordError as error:
                raise ToolError(str(error)) from error

        @server.tool(annotations=write)
        async def word_open_working_copy(document_id:DocId,workspace:Annotated[str,Field(min_length=1,max_length=1000)]) -> dict:
            """Create a private working copy from the entire live document."""
            return await invoke("open_working_copy",document_id=document_id,workspace=workspace)

        @server.tool(annotations=write)
        async def word_finish_working_copy(document_id:DocId,publish:bool=False) -> dict:
            """Close a working copy and optionally save its DOCX in its workspace."""
            return await invoke("finish_working_copy",document_id=document_id,publish=publish)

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
    async def word_read_content(document_id:DocId,start:Position=0,max_chars:Limit=10000,view:Literal['full','text','format']='full') -> dict:
        """Read live body text and paragraph boundaries/styles/spacing (rule 0=single, 1=1.5, 2=double, 3=at_least, 4=exactly, 5=multiple). Use returned paragraph start/end to select formatting ranges; never count characters yourself. Follow next_start to paginate. Preserves Word CR and table-cell markers."""
        result = await invoke("read_content",document_id=document_id,start=start,max_chars=max_chars)
        if view == 'format': result.pop('text',None)
        if view == 'text': result.pop('paragraphs',None)
        return result

    @server.tool(annotations=read)
    async def word_read_structure(document_id:DocId,start_paragraph:Annotated[int,Field(ge=1)]=1,limit:Annotated[int,Field(ge=1,le=100)]=100,session_key:DocId|None=None,outline_level:Annotated[int,Field(ge=1,le=9)]|None=None,snapshot_key:DocId|None=None,refresh_snapshot:bool=False) -> dict:
        """Omit outline_level for paged structure, format dictionaries and a batch fingerprint. The workbench supplies snapshot_key for one scan per run; follow next_start and reuse pages already read. Set refresh_snapshot only when the document changed or the user asks for a fresh read. For confirmed headings with live target_ref, pass outline_level (一级标题 = 1). Main body only."""
        return await invoke('read_structure',document_id=document_id,start_paragraph=start_paragraph,limit=limit,session_key=session_key,outline_level=outline_level,snapshot_key=snapshot_key,refresh_snapshot=refresh_snapshot)

    @server.tool(annotations=read)
    async def word_read_format_map(document_id:DocId,offset:Position=0,limit:Annotated[int,Field(ge=1,le=100)]=80,snapshot_key:DocId|None=None,refresh_snapshot:bool=False) -> dict:
        """Read style groups, section boundaries, table/TOC counts and short anchors. Use when the structure preview lacks an overview you need. The workbench supplies a per-run snapshot key; follow next_offset for another page of the same scan. Refresh only after a known document change."""
        return await invoke("read_format_map",document_id=document_id,offset=offset,limit=limit,snapshot_key=snapshot_key,refresh_snapshot=refresh_snapshot)

    @server.tool(annotations=read)
    async def word_read_format_differences(document_id:DocId,audit_ref:DocId,offset:Position=0,limit:Annotated[int,Field(ge=1,le=50)]=30,manual_only:bool=False) -> dict:
        """Read every actual/expected difference from an audited plan; set manual_only to find differences that cannot be applied in tracked mode."""
        return await invoke("read_format_differences",document_id=document_id,audit_ref=audit_ref,offset=offset,limit=limit,manual_only=manual_only)

    @server.tool(annotations=read)
    async def word_audit_format(document_id:DocId,groups:Annotated[list[FormatGroup],Field(max_length=40)],page_groups:Annotated[list[PageGroup],Field(max_length=30)],track_changes:bool=True) -> dict:
        """Audit multiple formatting rules in one scan. Paragraph groups use inclusive start/end, exact style, outline_level (10 is body), and/or explicit paragraph_indices. Targets nonempty body paragraphs outside tables. Paragraph properties: font_east_asia, font_latin, font_size, bold, character_spacing_pt, alignment(left/center/right/justify), line_rule(single/one_and_half/double/at_least/exactly/multiple), line_pt, before_pt, after_pt, first_line_pt, page_break_before, keep_with_next. Page groups target a section number or all sections. Properties: width_mm, height_mm, top_mm, bottom_mm, left_mm, right_mm, gutter_mm, header_mm, footer_mm, different_odd_even, section_start(continuous/new_column/new_page/even_page/odd_page). Returns exact counts and up to four samples per group. Review mode marks unsupported properties manual; apply only the returned plan_ref."""
        return await invoke("audit_format",document_id=document_id,groups=[g.model_dump(exclude_none=True) for g in groups],page_groups=[g.model_dump(exclude_none=True) for g in page_groups],track_changes=track_changes)

    @server.tool(annotations=read)
    async def word_inspect_format_plan(document_id:DocId,plan_ref:DocId) -> dict:
        """Show the formatting plan that was audited."""
        return await invoke("inspect_format_plan",document_id=document_id,plan_ref=plan_ref)

    @server.tool(annotations=write)
    async def word_apply_format_plan(document_id:DocId,plan_ref:DocId,request_id:DocId,track_changes:bool=True) -> dict:
        """Apply the audited formatting differences in one undo group and verify changed properties. A changed plan target or a different editing mode rejects the entire plan before writing. Does not save."""
        return await invoke("apply_format_plan",document_id=document_id,plan_ref=plan_ref,request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=read)
    async def word_search_content(document_id:DocId,query:Annotated[str,Field(min_length=1,max_length=2000)],offset:Annotated[int,Field(ge=0)]=0,limit:Annotated[int,Field(ge=1,le=30)]=8,exact:bool=False,section_path:list[str]|None=None,style:str|None=None,session_key:DocId|None=None) -> dict:
        """Search live paragraphs with local Chinese bigram BM25 or exact matching. Results are not a complete review. No match does not prove absence. Read targets again before edits."""
        return await invoke('search_content',document_id=document_id,query=query,offset=offset,limit=limit,exact=exact,section_path=section_path,style=style,session_key=session_key)

    @server.tool(annotations=read)
    async def word_read_section(document_id:DocId,start_paragraph:Annotated[int,Field(ge=1)],max_chars:Limit=10000) -> dict:
        """Read a heading's section or a plain paragraph. Continue with word_read_content from next_start, bounded by section_end. Main body only."""
        return await invoke('read_section',document_id=document_id,start_paragraph=start_paragraph,max_chars=max_chars)

    @server.tool(annotations=read)
    async def word_prepare_format_batch(document_id:DocId,paragraph_indices:Annotated[list[int],Field(min_length=1,max_length=100)],properties:dict,expected_fingerprint:DocId) -> dict:
        """Prepare 1-100 exact non-table paragraphs for formatting. Read structure first and pass its fingerprint as expected_fingerprint; after any write reread structure. properties: style, font_name, font_size, rule(single/one_and_half/double), before_pt, after_pt. Returns preview and expiring batch_ref; no write."""
        return await invoke('prepare_format_batch',document_id=document_id,paragraph_indices=paragraph_indices,properties=properties,expected_fingerprint=expected_fingerprint)

    @server.tool(annotations=read)
    async def word_inspect_format_batch(document_id:DocId,batch_ref:DocId) -> dict:
        """Validate prepared batch and show all targets for approval. Does not modify Word."""
        return await invoke('inspect_format_batch',document_id=document_id,batch_ref=batch_ref)

    @server.tool(annotations=write)
    async def word_apply_format_batch(document_id:DocId,batch_ref:DocId,request_id:DocId,track_changes:bool=True) -> dict:
        """Apply prepared formatting after validating the entire live snapshot. Style then explicit properties. One undo group per batch, not a transaction. On partial failure stop; never retry. No save."""
        return await invoke('apply_format_batch',document_id=document_id,batch_ref=batch_ref,request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=read)
    async def word_find_text(document_id:DocId,text:Annotated[str,Field(min_length=1,max_length=2000)],match_case:bool=False,limit:Annotated[int,Field(ge=1,le=100)]=30) -> dict:
        """Find literal text in the live main body. Returns exact target references for edits, including ambiguous matches."""
        return await invoke("find_text",document_id=document_id,text=text,match_case=match_case,limit=limit)

    @server.tool(annotations=write)
    async def word_replace_text(document_id:DocId,target_ref:DocId,text:Text,request_id:DocId,expected_text:Text|None=None,track_changes:bool=True) -> dict:
        """Replace a freshly read exact target. For names and IDs first find the literal token with word_find_text, then replace only that match. Omit expected_text to validate the server's original snapshot without copying Word paragraph markers. Never use this to replace a larger range than requested. Does not save."""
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
    async def word_apply_style(document_id:DocId,target_ref:DocId,style:Annotated[str,Field(min_length=1,max_length=255)],request_id:DocId,expected_text:Text|None=None,track_changes:bool=True) -> dict:
        """Apply an existing localized Word style to a freshly read exact range. Omit expected_text: the server validates its original read snapshot. Paragraph styles affect containing paragraphs. Reread after each write."""
        return await invoke("modify_range",document_id=document_id,target_ref=target_ref,expected_text=expected_text,operation="apply_style",values={"style":style},request_id=request_id,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_set_format(document_id:DocId,target_ref:DocId,request_id:DocId,expected_text:Text|None=None,bold:bool|None=None,italic:bool|None=None,font_size:Annotated[float,Field(ge=1,le=1638)]|None=None,font_name:Annotated[str,Field(min_length=1,max_length=100)]|None=None,alignment:Literal["left","center","right","justify"]|None=None,track_changes:bool=True) -> dict:
        """Set explicit font/paragraph properties on the exact freshly read range. Omit expected_text: the server validates its original snapshot including CR and cell markers. Read only the desired heading, not adjacent body text. Reread after each write. Font name sets Latin and East Asian fonts. Font sizes are points (二号=22, 三号=16, 四号=14). Omitted properties stay unchanged. Alignment affects containing paragraphs."""
        values={"bold":bold,"italic":italic,"font_size":font_size,"font_name":font_name,"alignment":alignment}
        if all(value is None for value in values.values()):
            raise ToolError(json.dumps({"ok":False,"error":{"code":"INVALID_ARGUMENT","message":"至少提供一种格式属性。","execution_status":"not_applied"}},ensure_ascii=False))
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

    @server.tool(annotations=read)
    async def word_read_page_layout(document_id:DocId) -> dict:
        """Read each section's margins in cm, paper size and header variants; returns section_ref for checked changes."""
        return await invoke('read_page_layout',document_id=document_id)

    @server.tool(annotations=write)
    async def word_set_page_margins(document_id:DocId,section_ref:DocId,request_id:DocId,top_cm:Annotated[float,Field(ge=0,le=30)]|None=None,bottom_cm:Annotated[float,Field(ge=0,le=30)]|None=None,left_cm:Annotated[float,Field(ge=0,le=30)]|None=None,right_cm:Annotated[float,Field(ge=0,le=30)]|None=None,track_changes:bool=False) -> dict:
        """Set margins of one previously read section in centimeters. Omitted margins stay unchanged. Repeat read/change for other sections. Does not save."""
        return await invoke('set_page_margins',document_id=document_id,section_ref=section_ref,request_id=request_id,top_cm=top_cm,bottom_cm=bottom_cm,left_cm=left_cm,right_cm=right_cm,track_changes=track_changes)

    @server.tool(annotations=write)
    async def word_set_paragraph_spacing(document_id:DocId,target_ref:DocId,request_id:DocId,rule:Literal['single','one_and_half','double','at_least','exactly','multiple'],expected_text:Text|None=None,value:Annotated[float,Field(gt=0,le=1000)]|None=None,before_pt:Annotated[float,Field(ge=0,le=1584)]|None=None,after_pt:Annotated[float,Field(ge=0,le=1584)]|None=None,track_changes:bool=True) -> dict:
        """Set spacing for ALL paragraphs containing the exact read range, not the section following a heading match. First read the FULL intended range using word_read_content(start, max_chars=end-start), then pass its target_ref. Omit expected_text: the server checks the original read snapshot for changes. For >20000 positions, read and format successive chunks, rereading after each write. exactly/at_least value is points; multiple value is line multiplier; double/single/one_and_half omit value. before_pt/after_pt are points. Returns actual spacing and affected range. Undoable, no save."""
        return await invoke('set_paragraph_spacing',document_id=document_id,target_ref=target_ref,expected_text=expected_text,request_id=request_id,rule=rule,value=value,before_pt=before_pt,after_pt=after_pt,track_changes=track_changes)

    @server.tool(annotations=read)
    async def word_read_header_footer(document_id:DocId,section_index:Annotated[int,Field(ge=1)]=1,kind:Literal['header','footer']='header',variant:Literal['primary','first_page','even_pages']='primary') -> dict:
        """Read one section's header/footer text, fields, image counts and linking state. Returns header_footer_ref. Body reads do not include these stories."""
        return await invoke('read_header_footer',document_id=document_id,section_index=section_index,kind=kind,variant=variant)

    @server.tool(annotations=read)
    async def word_read_page_numbers(document_id:DocId,section_index:Annotated[int,Field(ge=1)]=1,variant:Literal["primary","first_page","even_pages"]="primary") -> dict:
        """Inspect actual page-number style and restart, footer fields, and whether a section can be safely edited. Number style 0 is Arabic, 1 upper Roman, 2 lower Roman. Alignment 0 left, 1 center, 2 right."""
        return await invoke("read_page_numbers",document_id=document_id,section_index=section_index,variant=variant)

    @server.tool(annotations=write)
    async def word_set_page_numbers(document_id:DocId,page_number_ref:DocId,request_id:DocId,number_style:Literal["arabic","roman_upper","roman_lower"],restart:bool,starting_number:Annotated[int,Field(ge=0,le=99999)]=1,font_name:Annotated[str,Field(min_length=1,max_length=100)]="Times New Roman",font_size:Annotated[float,Field(ge=1,le=100)]=9,alignment:Literal["left","center","right"]="center",affect_linked_sections:bool=False) -> dict:
        """Format a PAGE field or insert one in an empty footer. Requires a current page_number_ref, confirmed section boundaries and an untracked copy. A linked following section needs explicit user approval."""
        return await invoke("set_page_numbers",document_id=document_id,page_number_ref=page_number_ref,request_id=request_id,number_style=number_style,restart=restart,starting_number=starting_number,font_name=font_name,font_size=font_size,alignment=alignment,affect_linked_sections=affect_linked_sections)

    @server.tool(annotations=write)
    async def word_set_header_footer(document_id:DocId,header_footer_ref:DocId,expected_text:Text,text:Text,request_id:DocId,alignment:Literal['left','center','right']|None=None,affect_linked_sections:bool=False) -> dict:
        """Replace a previously read plain-text header/footer. Unlinks from previous section; first/even variants enable corresponding page setup. Rejects fields/images/tables. Following linked sections require explicit affect_linked_sections=true approval. No save."""
        return await invoke('set_header_footer',document_id=document_id,header_footer_ref=header_footer_ref,expected_text=expected_text,text=text,request_id=request_id,alignment=alignment,affect_linked_sections=affect_linked_sections)

    @server.tool(annotations=write)
    async def word_insert_image(document_id:DocId,target_ref:DocId,expected_text:Text,image_path:Annotated[str,Field(min_length=1,max_length=1000)],request_id:DocId,width_cm:Annotated[float,Field(gt=0,le=50)]|None=None,height_cm:Annotated[float,Field(gt=0,le=50)]|None=None,alt_text:Annotated[str,Field(max_length=2000)]='') -> dict:
        """Embed local PNG/JPEG/BMP/GIF/TIFF as an inline picture at a read collapsed caret. Absolute path, <=50MB. Supply only width_cm OR height_cm to preserve aspect ratio. Does not fetch URLs or save."""
        return await invoke('insert_image',document_id=document_id,target_ref=target_ref,expected_text=expected_text,image_path=image_path,request_id=request_id,width_cm=width_cm,height_cm=height_cm,alt_text=alt_text)

    @server.tool(annotations=read)
    async def word_list_tables_of_contents(document_id:DocId) -> dict:
        """List existing automatic Word tables of contents and toc_ref. Plain manually typed contents are not TOC objects."""
        return await invoke('list_tocs',document_id=document_id)

    @server.tool(annotations=write)
    async def word_update_table_of_contents(document_id:DocId,toc_ref:DocId,request_id:DocId,page_numbers_only:bool=False) -> dict:
        """Update an existing previously read TOC's entries and page numbers, or only page numbers. Does not create a TOC or save. Re-read references after updating."""
        return await invoke('update_toc',document_id=document_id,toc_ref=toc_ref,request_id=request_id,page_numbers_only=page_numbers_only)

    @server.tool(annotations=write)
    async def word_edit_table_structure(document_id:DocId,table_ref:DocId,axis:Literal['row','column'],action:Literal['insert','delete'],index:Annotated[int,Field(ge=1)],request_id:DocId,count:Annotated[int,Field(ge=1,le=30)]=1) -> dict:
        """Insert/delete rows or columns in a regular unmerged, non-nested table read via word_read_table. One-based index: insert BEFORE index, size+1 appends; delete starts at index and removes content. Cannot delete every row/column. No save; structural edits use undo, not tracked revisions."""
        return await invoke('edit_table_structure',document_id=document_id,table_ref=table_ref,axis=axis,action=action,index=index,count=count,request_id=request_id)

    @server.tool(annotations=write)
    async def word_merge_table_cells(document_id:DocId,table_ref:DocId,start_row:Annotated[int,Field(ge=1)],start_column:Annotated[int,Field(ge=1)],end_row:Annotated[int,Field(ge=1)],end_column:Annotated[int,Field(ge=1)],request_id:DocId) -> dict:
        """Merge a rectangular block in a previously read regular unmerged, non-nested table. Word combines cell content. One-based inclusive coordinates. Re-read table after merge. No save; undoable, not tracked revisions."""
        return await invoke('merge_table_cells',document_id=document_id,table_ref=table_ref,start_row=start_row,start_column=start_column,end_row=end_row,end_column=end_column,request_id=request_id)

    return server


def main():
    # MCP clients decode diagnostic pipes as UTF-8, including on Windows.
    import sys
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")
    create_server(workbench=os.getenv("YCORE_WORKBENCH") == "1").run(transport="stdio")
