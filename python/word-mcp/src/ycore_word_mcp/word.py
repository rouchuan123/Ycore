"""Live read adapter. Reading never activates, saves or closes a document."""
import hashlib
import sys
from contextlib import contextmanager
from uuid import uuid4
from .errors import WordError, translate_error


from .layout import LayoutTools
from .context_tools import ContextTools
from .copies import CopyTools
from .format_plan import FormatPlanTools


class WordBackend(ContextTools, LayoutTools, CopyTools, FormatPlanTools):
    def __init__(self):
        if sys.platform != "win32":
            raise WordError("UNSUPPORTED_PLATFORM", "需要 Windows 和桌面 Microsoft Word。")
        import pythoncom
        import win32com.client
        self.com = pythoncom
        self.client = win32com.client
        self.com.CoInitializeEx(self.com.COINIT_APARTMENTTHREADED)
        self.documents = {}
        self.working_copies = {}
        self.format_plans = {}
        self.targets = {}
        self.revisions = {}
        self.layout_refs = {}
        from .journal import OperationJournal
        self.operations = OperationJournal()

    def pump(self):
        self.com.PumpWaitingMessages()

    def close(self):
        for copy_id in list(self.working_copies):
            try:
                self.finish_working_copy(copy_id)
            except Exception:
                pass
        self.targets.clear()
        self.revisions.clear()
        self.documents.clear()
        self.layout_refs.clear()
        self.operations.close()
        self.com.CoUninitialize()

    def identity(self, obj):
        return obj._oleobj_.QueryInterface(self.com.IID_IUnknown)

    def applications(self):
        apps, warnings = [], []
        try:
            apps.append(self.client.GetActiveObject("Word.Application"))
        except self.com.com_error as error:
            if error.hresult != -2147221021:
                warnings.append(translate_error(error).code)
        rot = self.com.GetRunningObjectTable()
        for moniker in rot:
            try:
                name = moniker.GetDisplayName(self.com.CreateBindCtx(0), None)
                if not name.lower().endswith((".doc", ".docx", ".docm", ".dotx")):
                    continue
                obj = self.client.Dispatch(rot.GetObject(moniker).QueryInterface(self.com.IID_IDispatch))
                if str(obj.Application.Name) == "Microsoft Word":
                    apps.append(obj.Application)
            except Exception:
                continue
        from .windows import native_applications
        native, issues = native_applications(self.com, self.client)
        apps.extend(native)
        warnings.extend(issues)
        unique, identities = [], []
        for app in apps:
            identity = self.identity(app)
            if identity not in identities:
                identities.append(identity)
                unique.append(app)
        return unique, sorted(set(warnings))

    def refresh(self):
        apps, warnings = self.applications()
        if not apps:
            if warnings:
                raise WordError("WORD_UNAVAILABLE", "无法访问 Word，请检查弹窗和运行权限。")
            self.documents.clear()
            self.targets.clear()
            raise WordError("WORD_NOT_RUNNING", "请先打开 Microsoft Word 文档。")
        current = {}
        for app in apps:
            try:
                for i in range(1, int(app.Documents.Count) + 1):
                    doc = app.Documents.Item(i)
                    identity = self.identity(doc)
                    if any(self.identity(copy[0]) == identity for copy in self.working_copies.values()):
                        continue
                    key = next((k for k, v in self.documents.items() if v[0] == identity), None)
                    current[key or "doc_" + uuid4().hex] = (identity, doc)
                if int(app.ProtectedViewWindows.Count):
                    warnings.append("PROTECTED_VIEW_DOCUMENTS_OMITTED")
            except (AttributeError, self.com.com_error):
                warnings.append("WORD_INSTANCE_DISCONNECTED")
        self.documents = current
        self.targets = {k:v for k,v in self.targets.items() if v["document_id"] in current or v["document_id"] in self.working_copies}
        return warnings

    def document(self, document_id):
        if document_id in self.working_copies:
            return self.working_copies[document_id][0]
        self.refresh()
        if document_id not in self.documents:
            raise WordError("DOCUMENT_NOT_FOUND", "文档已关闭或 ID 失效，请重新列出文档。")
        return self.documents[document_id][1]

    def info(self, key, doc):
        import win32process
        instance_id = win32process.GetWindowThreadProcessId(int(doc.Windows.Item(1).Hwnd))[1]
        return {"document_id": key, "name": str(doc.Name),
                "path": str(doc.FullName) if str(doc.Path) else None,
                "saved": bool(doc.Saved), "read_only": bool(doc.ReadOnly),
                "active_in_instance": self.identity(doc.Application.ActiveDocument) == self.identity(doc),
                "instance_id": str(instance_id), "track_revisions": bool(doc.TrackRevisions),
                "visible": bool(doc.Application.Visible), "track_formatting": bool(doc.TrackFormatting),
                "protection_type": int(doc.ProtectionType)}

    def list_documents(self):
        warnings = self.refresh()
        return {"ok":True, "documents":[self.info(k,v[1]) for k,v in self.documents.items()], "warnings":warnings}

    def get_document_info(self, document_id):
        doc = self.document(document_id)
        return {"ok":True, **self.info(document_id,doc), "body_start":int(doc.Content.Start),
                "body_end":int(doc.Content.End), "paragraph_count":int(doc.Paragraphs.Count),
                "table_count":int(doc.Tables.Count), "content_source":"live_word"}

    def range_data(self, document_id, rng):
        text = str(rng.Text or "")
        key = "target_" + uuid4().hex
        if len(self.targets) >= 500:
            self.targets.pop(next(iter(self.targets)))
        self.targets[key] = {"document_id":document_id, "range":rng.Duplicate, "text":text}
        return {"start":int(rng.Start), "end":int(rng.End), "story_type":int(rng.StoryType),
                "text":text, "target_ref":key,
                "text_sha256":hashlib.sha256(text.encode("utf-8",errors="surrogatepass")).hexdigest()}

    def get_selection(self, document_id, max_chars=10000):
        doc = self.document(document_id)
        if document_id in self.working_copies:
            selected = self.working_copies[document_id][2]
            if selected is None:
                raise WordError("SELECTION_IN_OTHER_DOCUMENT", "创建副本时原文档没有活动选区。")
            start, end = selected
            if end > int(doc.Content.End):
                raise WordError("STALE_TARGET", "原始选区已无法映射到修改后的副本。")
            rng = doc.Range(start, end)
        else:
            selection = doc.Application.Selection
            if self.identity(selection.Document) != self.identity(doc):
                raise WordError("SELECTION_IN_OTHER_DOCUMENT", "选区属于其他文档，请在目标文档中选择内容。")
            rng = selection.Range.Duplicate
            start,end = int(rng.Start),int(rng.End)
        rng.SetRange(start,min(end,start+max_chars))
        return {"ok":True,"document_id":document_id,"selection_start":start,"selection_end":end,
                "collapsed":start==end, **self.range_data(document_id,rng),
                "truncated":int(rng.End)<end,"saved":bool(doc.Saved),"content_source":"live_word"}

    def read_content(self, document_id, start=0, max_chars=10000):
        doc = self.document(document_id)
        end = int(doc.Content.End)
        if start < int(doc.Content.Start) or start > end:
            raise WordError("INVALID_RANGE", "正文起点超出范围，请重新读取文档状态。")
        stop = min(end,start+max_chars)
        rng = doc.Range(start,stop)
        paragraphs = []
        for paragraph in rng.Paragraphs:
            pr = paragraph.Range
            if int(pr.Start) >= stop:
                break
            paragraphs.append({'start':int(pr.Start),'end':int(pr.End),
                               'style':str(pr.Style.NameLocal) if pr.Style is not None else None,
                               'outline_level':int(paragraph.OutlineLevel),
                               'line_spacing_rule':int(paragraph.Format.LineSpacingRule),
                               'line_spacing_pt':float(paragraph.Format.LineSpacing)})
        return {"ok":True,"document_id":document_id,**self.range_data(document_id,doc.Range(start,stop)),
                "paragraphs":paragraphs,
                "body_end":end,"next_start":stop if stop<end else None,"truncated":stop<end,
                "saved":bool(doc.Saved),"content_source":"live_word"}

    def target(self, document_id, target_ref, expected_text):
        entry = self.targets.get(target_ref)
        if entry is None or entry["document_id"] != document_id:
            raise WordError("STALE_TARGET", "目标引用已失效，请重新读取目标。")
        rng = entry["range"].Duplicate
        if str(rng.Text or "") != entry["text"] or (expected_text is not None and entry["text"] != expected_text):
            raise WordError("STALE_TARGET", "原文已改变，请重新读取后再修改。")
        return rng

    @contextmanager
    def mutation(self, doc, label, track_changes=True):
        import win32event
        import win32api
        mutex = win32event.CreateMutex(None,False,"Local\\YCoreWordMutation")
        acquired = False
        record = None
        recording = False
        previous_doc = None
        previous_tracking = None
        previous_formatting = None
        body_failed = False
        try:
            app = doc.Application
            wait = win32event.WaitForSingleObject(mutex,5000)
            if wait not in (win32event.WAIT_OBJECT_0,win32event.WAIT_ABANDONED):
                raise WordError("WORD_BUSY", "其他 Agent 正在修改 Word，请稍后重试。")
            acquired = True
            if bool(doc.ReadOnly) or int(doc.ProtectionType) != -1:
                raise WordError("DOCUMENT_READ_ONLY", "文档只读或受保护，无法修改。")
            if self.identity(app.ActiveDocument) != self.identity(doc):
                previous_doc = app.ActiveDocument
                doc.Activate()
            record = app.UndoRecord
            if record.IsRecordingCustomRecord:
                raise WordError("WORD_BUSY", "Word 正在记录其他操作，请稍后重试。")
            record.StartCustomRecord(label[:64])
            recording = True
            previous_tracking = bool(doc.TrackRevisions)
            doc.TrackRevisions = bool(track_changes)
            if track_changes:
                previous_formatting = bool(doc.TrackFormatting)
                doc.TrackFormatting = True
            yield
        except BaseException:
            body_failed = True
            raise
        finally:
            if recording:
                getattr(self,'format_batches',{}).clear()
                getattr(self,'context_index_fingerprints',{}).clear()
                getattr(self,'structure_pages',{}).clear()
            cleanup_errors = []
            def cleanup(action):
                try:
                    action()
                except Exception as error:
                    cleanup_errors.append(error)
            try:
                if previous_tracking is not None:
                    cleanup(lambda: setattr(doc,"TrackRevisions",previous_tracking))
                if previous_formatting is not None:
                    cleanup(lambda: setattr(doc,"TrackFormatting",previous_formatting))
                if recording:
                    cleanup(record.EndCustomRecord)
                if previous_doc is not None:
                    cleanup(previous_doc.Activate)
            finally:
                try:
                    if acquired:
                        win32event.ReleaseMutex(mutex)
                finally:
                    win32api.CloseHandle(mutex)
            if cleanup_errors and not body_failed:
                raise WordError("EXECUTION_STATE_UNKNOWN", "操作结束时无法恢复 Word 状态，请检查文档、修订设置和撤销记录，勿自动重试。") from cleanup_errors[0]

    def find_text(self, document_id, text, match_case=False, limit=30):
        doc = self.document(document_id)
        if not text or len(text)>2000:
            raise WordError("INVALID_ARGUMENT", "搜索文本长度必须为 1 到 2000。")
        rng = doc.Content.Duplicate
        end = int(rng.End)
        matches = []
        while len(matches)<limit:
            find = rng.Find
            find.ClearFormatting()
            if not find.Execute(FindText=text,MatchCase=match_case,MatchWholeWord=False,
                                MatchWildcards=False,MatchSoundsLike=False,MatchAllWordForms=False,
                                Forward=True,Wrap=0,Format=False):
                break
            matches.append(self.range_data(document_id,rng))
            next_pos = int(rng.End)
            if next_pos >= end:
                break
            rng.SetRange(next_pos,end)
        return {"ok":True,"document_id":document_id,"matches":matches,"limit_reached":len(matches)==limit}

    def list_styles(self, document_id):
        doc = self.document(document_id)
        return {"ok":True,"document_id":document_id,"styles":[
            {"name":str(style.NameLocal),"type":int(style.Type),"built_in":bool(style.BuiltIn)}
            for style in doc.Styles]}

    def read_table(self, document_id, table_index, start_row=1, max_rows=30):
        doc = self.document(document_id)
        if not 1 <= table_index <= int(doc.Tables.Count):
            raise WordError("TABLE_NOT_FOUND", "表格编号不存在，请重新读取文档信息。")
        table = doc.Tables.Item(table_index)
        cells = []
        for cell in table.Range.Cells:
            row = int(cell.RowIndex)
            if start_row <= row < start_row + max_rows:
                rng = cell.Range.Duplicate
                rng.End -= 1
                cells.append({"row":row,"column":int(cell.ColumnIndex),
                              **self.range_data(document_id,rng)})
        return {"ok":True,"document_id":document_id,"table_index":table_index,
                "cells":cells,"start_row":start_row,"max_rows":max_rows,
                "table_ref":self.remember_layout(document_id,"table",table,self.table_state(table)),
                "content_source":"live_word"}

    def list_comments(self, document_id, start=1, limit=50):
        doc = self.document(document_id)
        total = int(doc.Comments.Count)
        comments = []
        for index in range(start,min(total+1,start+limit)):
            comment = doc.Comments.Item(index)
            comments.append({"index":index,"author":str(comment.Author),
                "text":str(comment.Range.Text),"scope":self.range_data(document_id,comment.Scope)})
        return {"ok":True,"document_id":document_id,"comments":comments,"total":total,
                "next_start":start+limit if start+limit<=total else None}

    def list_revisions(self, document_id, start=1, limit=50):
        doc = self.document(document_id)
        total = int(doc.Revisions.Count)
        revisions = []
        for index in range(start,min(total+1,start+limit)):
            revision = doc.Revisions.Item(index)
            reference = "revision_" + uuid4().hex
            if len(self.revisions)>=500:
                self.revisions.pop(next(iter(self.revisions)))
            self.revisions[reference] = {"document_id":document_id,"object":revision,
                "text":str(revision.Range.Text),"type":int(revision.Type),"author":str(revision.Author)}
            revisions.append({"index":index,"author":str(revision.Author),"type":int(revision.Type),
                "revision_ref":reference,"range":self.range_data(document_id,revision.Range)})
        return {"ok":True,"document_id":document_id,"revisions":revisions,"total":total,
                "next_start":start+limit if start+limit<=total else None}

    def check_document(self, document_id):
        doc = self.document(document_id)
        findings = []
        previous_level = None
        for index,paragraph in enumerate(doc.Paragraphs,1):
            level = int(paragraph.OutlineLevel)
            if level < 10:
                if previous_level is not None and level > previous_level + 1:
                    findings.append({"code":"HEADING_LEVEL_GAP","paragraph":index,
                        "message":f"标题层级从 {previous_level} 跳到 {level}",
                        "range":self.range_data(document_id,paragraph.Range)})
                previous_level = level
        return {"ok":True,"document_id":document_id,"findings":findings,
                "checks_performed":["main_body_heading_level_sequence"],
                "revision_count":int(doc.Revisions.Count),"comment_count":int(doc.Comments.Count),
                "scope":"main_body","visual_layout_checked":False,"content_source":"live_word"}

    def edit_text(self, document_id, target_ref, expected_text, text, operation, request_id, track_changes=True):
        import json
        payload = [document_id,target_ref,expected_text,text,operation,track_changes]
        fingerprint = hashlib.sha256(json.dumps(payload,ensure_ascii=False).encode()).hexdigest()
        if request_id in self.operations:
            previous = self.operations[request_id]
            if previous["fingerprint"] != fingerprint:
                raise WordError("REQUEST_ID_REUSED", "request_id 已用于其他参数。")
            if "result" not in previous:
                raise WordError("EXECUTION_STATE_UNKNOWN", "此请求曾开始执行但未确认结果，请检查 Word，勿自动重试。")
            return {**previous["result"],"replayed":True}
        if any(ord(char)<32 and char not in "\r\n\t" for char in text):
            raise WordError("INVALID_ARGUMENT", "文字包含不支持的控制字符。")
        if operation not in {"replace","delete","insert_before","insert_after"}:
            raise WordError("INVALID_ARGUMENT", "不支持的文字操作。")
        doc = self.document(document_id)
        with self.mutation(doc,"YCore: " + operation,track_changes):
            try:
                rng = self.target(document_id,target_ref,expected_text)
                if "\x07" in str(rng.Text or ""):
                    raise WordError("UNSUPPORTED_STRUCTURE", "目标跨越表格单元格边界，请缩小范围。")
            except WordError as error:
                error.execution_status = "not_applied"
                raise
            # A recorded but unfinished operation is never automatically repeated.
            self.operations[request_id] = {"fingerprint":fingerprint}
            normalized = text.replace("\r\n","\r").replace("\n","\r")
            try:
                if operation == "replace": rng.Text = normalized
                elif operation == "delete": rng.Delete()
                elif operation == "insert_before": rng.InsertBefore(normalized)
                else: rng.InsertAfter(normalized)
            except Exception as error:
                raise WordError("PARTIAL_APPLY", "修改可能部分执行，请检查 Word 或使用撤销。") from error
        result = {"ok":True,"document_id":document_id,"operation_id":request_id,
                  "execution_status":"applied","tracked":track_changes,
                  "saved_to_disk":bool(doc.Saved),"undo_group_created":True}
        self.operations.complete(request_id,result)
        self.targets.clear()
        return result

    def modify_range(self, document_id, target_ref, expected_text, operation, values, request_id, track_changes=True):
        if operation in {'set_format', 'apply_style'}:
            return self.format_range(document_id, target_ref, expected_text, operation, values, request_id, track_changes)
        import json
        fingerprint = hashlib.sha256(json.dumps([document_id,target_ref,expected_text,operation,values,track_changes],sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        previous = self.operations.get(request_id)
        if previous:
            if previous["fingerprint"] != fingerprint:
                raise WordError("REQUEST_ID_REUSED", "request_id 已用于其他参数。")
            if "result" not in previous:
                raise WordError("EXECUTION_STATE_UNKNOWN", "请求曾开始执行，请检查 Word，勿自动重试。")
            return {**previous["result"],"replayed":True}
        doc = self.document(document_id)
        with self.mutation(doc,"YCore: " + operation,track_changes):
            rng = self.target(document_id,target_ref,expected_text)
            if operation == "apply_style":
                try:
                    style = doc.Styles.Item(values["style"])
                except Exception as error:
                    raise WordError("STYLE_NOT_FOUND", "样式不存在，请先查询实际样式名称。") from error
            elif operation == "insert_table":
                if int(rng.Start) != int(rng.End) or bool(rng.Information(12)):
                    raise WordError("INVALID_RANGE", "请使用表格外的空插入点创建表格。")
            elif operation not in {"set_format","add_comment"}:
                raise WordError("INVALID_ARGUMENT", "不支持的范围操作。")
            self.operations[request_id] = {"fingerprint":fingerprint}
            try:
                if operation == "apply_style":
                    rng.Style = style
                elif operation == "set_format":
                    for key,attribute in {"bold":"Bold","italic":"Italic","font_size":"Size","font_name":"Name"}.items():
                        if values.get(key) is not None:
                            setattr(rng.Font,attribute,values[key])
                    if values.get("alignment") is not None:
                        rng.ParagraphFormat.Alignment = {"left":0,"center":1,"right":2,"justify":3}[values["alignment"]]
                elif operation == "add_comment":
                    doc.Comments.Add(rng,values["text"])
                elif operation == "insert_table":
                    table = doc.Tables.Add(rng,values["rows"],values["columns"])
                    for row_index,row in enumerate(values.get("data") or [],1):
                        for column_index,text in enumerate(row,1):
                            table.Cell(row_index,column_index).Range.Text = text
            except Exception as error:
                raise WordError("PARTIAL_APPLY", "修改可能部分执行，请检查 Word 或撤销，勿自动重试。") from error
        result = {"ok":True,"document_id":document_id,"operation_id":request_id,
                  "execution_status":"applied","undo_group_created":True,"saved_to_disk":bool(doc.Saved)}
        self.operations.complete(request_id,result)
        self.targets.clear()
        return result

    def review_revision(self, document_id, revision_ref, expected_text, action, request_id):
        import json
        fingerprint = hashlib.sha256(json.dumps([document_id,revision_ref,expected_text,action],ensure_ascii=False).encode()).hexdigest()
        previous = self.operations.get(request_id)
        if previous:
            if previous["fingerprint"] != fingerprint:
                raise WordError("REQUEST_ID_REUSED", "request_id 已用于其他参数。")
            if "result" not in previous:
                raise WordError("EXECUTION_STATE_UNKNOWN", "此请求曾开始执行，请检查 Word，勿自动重试。")
            return {**previous["result"],"replayed":True}
        doc = self.document(document_id)
        with self.mutation(doc,"YCore: review revision",False):
            entry = self.revisions.get(revision_ref)
            if not entry or entry["document_id"]!=document_id or entry["text"]!=expected_text:
                raise WordError("STALE_REVISION", "修订引用已失效，请重新读取修订。")
            revision = entry["object"]
            try:
                valid = str(revision.Range.Text)==expected_text and int(revision.Type)==entry["type"] and str(revision.Author)==entry["author"]
            except Exception:
                valid = False
            if not valid:
                raise WordError("STALE_REVISION", "修订已改变，请重新读取修订。")
            if action not in {"accept","reject"}:
                raise WordError("INVALID_ARGUMENT", "未知修订操作。")
            self.operations[request_id] = {"fingerprint":fingerprint}
            try:
                if action=="accept": revision.Accept()
                else: revision.Reject()
            except Exception as error:
                raise WordError("PARTIAL_APPLY", "修订操作结果未知，请检查 Word，勿自动重试。") from error
        result = {"ok":True,"document_id":document_id,"operation_id":request_id,"execution_status":"applied","saved_to_disk":bool(doc.Saved)}
        self.operations.complete(request_id,result)
        self.targets.clear()
        self.revisions.clear()
        return result

    def update_table_cells(self, document_id, updates, request_id, track_changes=True):
        import json
        fingerprint = hashlib.sha256(json.dumps([document_id,updates,track_changes],sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        previous = self.operations.get(request_id)
        if previous:
            if previous["fingerprint"]!=fingerprint:
                raise WordError("REQUEST_ID_REUSED", "request_id 已用于其他参数。")
            if "result" not in previous:
                raise WordError("EXECUTION_STATE_UNKNOWN", "请求曾开始执行，请检查表格，勿自动重试。")
            return {**previous["result"],"replayed":True}
        if not updates or len(updates)>100 or sum(len(item["text"]) for item in updates)>50000:
            raise WordError("INVALID_ARGUMENT", "每批最多 100 个单元格、50000 个字符。")
        doc = self.document(document_id)
        with self.mutation(doc,"YCore: update table cells",track_changes):
            prepared, positions = [], set()
            targets = [(item,self.target(document_id,item["target_ref"],item["expected_text"])) for item in updates]
            for item,rng in targets:
                if any(ord(char)<32 and char not in "\r\n\t" for char in item["text"]):
                    raise WordError("INVALID_ARGUMENT", "单元格文字包含不支持的控制字符。")
                if not bool(rng.Information(12)) or int(rng.Cells.Count)!=1:
                    raise WordError("INVALID_CELL_TARGET", "目标必须是一个完整的表格单元格。")
                cell = rng.Cells.Item(1).Range
                if int(rng.Start)!=int(cell.Start) or int(rng.End)!=int(cell.End)-1:
                    raise WordError("STALE_TARGET", "单元格范围已改变或不是完整单元格，请重新调用 word_read_table。")
                position = (int(rng.StoryType),int(rng.Start),int(rng.End))
                if position in positions:
                    raise WordError("DUPLICATE_CELL", "同一批请求不能重复修改同一个单元格。")
                positions.add(position)
                text = item["text"].replace("\r\n","\r").replace("\n","\r")
                prepared.append((rng,text))
            self.operations[request_id] = {"fingerprint":fingerprint}
            try:
                for rng,text in sorted(prepared,key=lambda pair:int(pair[0].Start),reverse=True):
                    rng.Text = text
            except Exception as error:
                raise WordError("PARTIAL_APPLY", "表格修改可能部分执行，请检查或撤销，勿自动重试。") from error
        result = {"ok":True,"document_id":document_id,"operation_id":request_id,
                  "execution_status":"applied","updated_cells":len(updates),"undo_group_created":True,"saved_to_disk":bool(doc.Saved)}
        self.operations.complete(request_id,result)
        self.targets.clear()
        return result

    def save_or_export(self, document_id, operation, output_path, overwrite, request_id):
        import json
        from pathlib import Path
        fingerprint = hashlib.sha256(json.dumps([document_id,operation,output_path,overwrite],ensure_ascii=False).encode()).hexdigest()
        previous = self.operations.get(request_id)
        if previous:
            if previous["fingerprint"]!=fingerprint:
                raise WordError("REQUEST_ID_REUSED", "request_id 已用于其他参数。")
            if "result" not in previous:
                raise WordError("EXECUTION_STATE_UNKNOWN", "请求曾开始执行，请检查输出文件，勿自动重试。")
            return {**previous["result"],"replayed":True}
        doc = self.document(document_id)
        target = Path(output_path) if output_path else None
        if target:
            suffix = ".pdf" if operation=="export_pdf" else ".docx"
            if not target.is_absolute() or target.suffix.lower()!=suffix or not target.parent.is_dir():
                raise WordError("INVALID_PATH", f"请提供父目录已存在的绝对 {suffix} 路径。")
            if target.exists() and not overwrite:
                raise WordError("OUTPUT_EXISTS", "目标文件已存在；覆盖需要显式 overwrite=true。")
        elif operation=="export_pdf" or not str(doc.Path):
            raise WordError("OUTPUT_PATH_REQUIRED", "未命名文档保存或 PDF 导出需要输出路径。")
        if target and operation=="save" and bool(doc.HasVBProject):
            raise WordError("UNSUPPORTED_FORMAT", "含宏文档不能另存为 DOCX；请使用 Word 选择保留宏的格式。")
        # Serialize with all other MCP writers; save/export is not an undoable edit.
        import win32event
        import win32api
        mutex = win32event.CreateMutex(None,False,"Local\\YCoreWordMutation")
        acquired = False
        try:
            acquired = win32event.WaitForSingleObject(mutex,5000) in (win32event.WAIT_OBJECT_0,win32event.WAIT_ABANDONED)
            if not acquired:
                raise WordError("WORD_BUSY", "其他 Agent 正在修改 Word，请稍后重试。")
            if operation=="save" and bool(doc.ReadOnly):
                raise WordError("DOCUMENT_READ_ONLY", "文档只读，不能保存。")
            self.operations[request_id] = {"fingerprint":fingerprint}
            try:
                if operation=="export_pdf":
                    doc.ExportAsFixedFormat(str(target),17,False)
                elif target:
                    doc.SaveAs2(str(target),16)
                else:
                    doc.Save()
            except Exception as error:
                raise WordError("EXECUTION_STATE_UNKNOWN", "保存或导出结果未知，请检查 Word 与输出文件，勿自动重试。") from error
        finally:
            try:
                if acquired: win32event.ReleaseMutex(mutex)
            finally:
                win32api.CloseHandle(mutex)
        result = {"ok":True,"document_id":document_id,"operation_id":request_id,
                  "execution_status":"applied","output_path":str(target) if target else str(doc.FullName),
                  "saved_to_disk":bool(doc.Saved),"undo_group_created":False}
        self.operations.complete(request_id,result)
        return result
