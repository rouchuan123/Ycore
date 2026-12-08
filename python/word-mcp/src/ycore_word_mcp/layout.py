"""Layout operations on live Word objects, with read snapshots and durable receipts."""
import hashlib
import json
from pathlib import Path
from contextlib import contextmanager
from uuid import uuid4
from .errors import WordError


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode('utf-8', errors='surrogatepass')).hexdigest()


class LayoutTools:
    def format_range(self, document_id, target_ref, expected_text, operation, values, request_id, track_changes=True):
        def prepare(doc):
            entry = self.targets.get(target_ref)
            original = entry['text'] if entry and expected_text is None else expected_text
            rng = self.target(document_id, target_ref, original)
            style = None
            if operation == 'apply_style':
                try:
                    style = doc.Styles.Item(values['style'])
                except Exception as error:
                    raise WordError('STYLE_NOT_FOUND', '样式不存在，请先查询实际样式名称。') from error
            def execute():
                if operation == 'apply_style':
                    rng.Style = style
                else:
                    for key, attribute in {'bold':'Bold','italic':'Italic','font_size':'Size','font_name':'Name'}.items():
                        if values.get(key) is not None:
                            setattr(rng.Font, attribute, values[key])
                    if values.get('font_name') is not None:
                        rng.Font.NameFarEast = values['font_name']
                    if values.get('alignment') is not None:
                        rng.ParagraphFormat.Alignment = {'left':0,'center':1,'right':2,'justify':3}[values['alignment']]
                return {'start':int(rng.Start),'end':int(rng.End),'tracked':track_changes,
                        'font_name':str(rng.Font.Name),'font_name_far_east':str(rng.Font.NameFarEast),
                        'font_size':float(rng.Font.Size)}
            return execute
        return self.layout_write(document_id, operation, request_id,
                                 [target_ref, expected_text, values], prepare, track_changes)

    def remember_layout(self, document_id, kind, obj, state):
        if len(self.layout_refs) >= 300:
            self.layout_refs.pop(next(iter(self.layout_refs)))
        ref = 'layout_' + uuid4().hex
        self.layout_refs[ref] = (document_id, kind, obj, digest(state))
        return ref

    def layout_target(self, document_id, ref, kind, state_fn):
        entry = self.layout_refs.get(ref)
        if not entry or entry[:2] != (document_id, kind):
            raise WordError('STALE_TARGET', '排版引用已失效，请重新读取。')
        try:
            valid = digest(state_fn(entry[2])) == entry[3]
        except Exception:
            valid = False
        if not valid:
            raise WordError('STALE_TARGET', '排版对象或内容已改变，请重新读取后再操作。')
        return entry[2]

    def layout_write(self, document_id, operation, request_id, payload, prepare, track_changes=False):
        fingerprint = digest([document_id, operation, payload, track_changes])
        previous = self.operations.get(request_id)
        if previous:
            if previous['fingerprint'] != fingerprint:
                raise WordError('REQUEST_ID_REUSED', 'request_id 已用于其他参数。')
            if 'result' not in previous:
                raise WordError('EXECUTION_STATE_UNKNOWN', '操作曾开始但未确认结果，请检查 Word，勿自动重试。')
            return {**previous['result'], 'replayed': True}
        doc = self.document(document_id)
        with self.layout_lock():
            try:
                execute = prepare(doc)  # Validation cannot have written anything yet.
            except WordError as error:
                error.execution_status = 'not_applied'
                raise
            with self.mutation(doc, 'YCore: ' + operation, track_changes):
                self.operations[request_id] = {'fingerprint': fingerprint}
                try:
                    details = execute() or {}
                except Exception as error:
                    if isinstance(error, WordError) and error.code == 'PARTIAL_APPLY':
                        raise
                    raise WordError('PARTIAL_APPLY', '排版操作可能部分执行，请检查 Word 或撤销，勿自动重试。') from error
        result = {'ok': True, 'document_id': document_id, 'operation_id': request_id,
                  'execution_status': 'applied', 'undo_group_created': True,
                  'saved_to_disk': bool(doc.Saved), **details}
        self.operations.complete(request_id, result)
        self.targets.clear()
        self.layout_refs.clear()
        self.revisions.clear()
        return result

    @contextmanager
    def layout_lock(self):
        import win32event
        import win32api
        mutex = win32event.CreateMutex(None, False, 'Local\\YCoreWordMutation')
        acquired = False
        try:
            acquired = win32event.WaitForSingleObject(mutex, 5000) in (win32event.WAIT_OBJECT_0, win32event.WAIT_ABANDONED)
            if not acquired:
                raise WordError('WORD_BUSY', '其他 Agent 正在修改 Word，请稍后重试。')
            yield
        finally:
            if acquired: win32event.ReleaseMutex(mutex)
            win32api.CloseHandle(mutex)

    def section_state(self, section):
        p = section.PageSetup
        return {'start': int(section.Range.Start), 'end': int(section.Range.End),
                'top_cm': float(p.TopMargin) / (72 / 2.54), 'bottom_cm': float(p.BottomMargin) / (72 / 2.54),
                'left_cm': float(p.LeftMargin) / (72 / 2.54), 'right_cm': float(p.RightMargin) / (72 / 2.54),
                'page_width_pt': float(p.PageWidth), 'page_height_pt': float(p.PageHeight),
                'gutter_pt': float(p.Gutter), 'orientation': int(p.Orientation),
                'different_first_page': bool(p.DifferentFirstPageHeaderFooter),
                'different_odd_even': bool(p.OddAndEvenPagesHeaderFooter)}

    def read_page_layout(self, document_id):
        doc = self.document(document_id)
        sections = []
        for i in range(1, int(doc.Sections.Count) + 1):
            section = doc.Sections.Item(i)
            state = self.section_state(section)
            sections.append({'section_index': i, **state,
                             'section_ref': self.remember_layout(document_id, 'section', section, state)})
        return {'ok': True, 'document_id': document_id, 'sections': sections}

    def set_page_margins(self, document_id, section_ref, request_id, track_changes=False, **margins):
        values = {k: v for k, v in margins.items() if v is not None}
        def prepare(doc):
            if track_changes:
                raise WordError('UNSUPPORTED_REVIEW', '页边距暂不支持可拒绝还原的修订，请使用直接修改模式。')
            section = self.layout_target(document_id, section_ref, 'section', self.section_state)
            p = section.PageSetup
            mapping = {'top_cm': 'TopMargin', 'bottom_cm': 'BottomMargin', 'left_cm': 'LeftMargin', 'right_cm': 'RightMargin'}
            if not values or any(k not in mapping or not 0 <= v <= 30 for k, v in values.items()):
                raise WordError('INVALID_ARGUMENT', '请提供有效页边距（厘米）。')
            proposed = {k: values[k] * 72 / 2.54 if k in values else float(getattr(p, attr)) for k, attr in mapping.items()}
            if proposed['top_cm'] + proposed['bottom_cm'] >= float(p.PageHeight) or proposed['left_cm'] + proposed['right_cm'] + float(p.Gutter) >= float(p.PageWidth):
                raise WordError('INVALID_ARGUMENT', '页边距不能占满纸张，须保留正文区域。')
            def execute():
                for k, v in values.items():
                    setattr(p, mapping[k], v * 72 / 2.54)
            return execute
        return self.layout_write(document_id, 'page margins', request_id, [section_ref, values], prepare, track_changes)

    def set_paragraph_spacing(self, document_id, target_ref, expected_text=None, request_id=None, rule=None, value=None, before_pt=None, after_pt=None, track_changes=True):
        def prepare(doc):
            # Formatting preserves text: validate the server-held read snapshot without
            # requiring the model to reproduce CR, cell markers or long paragraphs.
            entry = self.targets.get(target_ref)
            original = entry['text'] if entry and expected_text is None else expected_text
            rng = self.target(document_id, target_ref, original)
            rules = {'single': 0, 'one_and_half': 1, 'double': 2, 'at_least': 3, 'exactly': 4, 'multiple': 5}
            if rule not in rules or (rule in {'at_least', 'exactly', 'multiple'} and (value is None or not 0 < value <= 1000)):
                raise WordError('INVALID_ARGUMENT', '固定/最小行距需要磅值，多倍行距需要倍数。')
            if rule in {'single', 'one_and_half', 'double'} and value is not None:
                raise WordError('INVALID_ARGUMENT', '单倍、1.5 倍和双倍行距无需 value。')
            if any(v is not None and not 0 <= v <= 1584 for v in [before_pt, after_pt]):
                raise WordError('INVALID_ARGUMENT', '段前段后间距超出范围。')
            def execute():
                fmt = rng.ParagraphFormat
                fmt.LineSpacingRule = rules[rule]
                if value is not None:
                    fmt.LineSpacing = value * 12 if rule == 'multiple' else value
                if before_pt is not None:
                    fmt.SpaceBeforeAuto = False
                    fmt.SpaceBefore = before_pt
                if after_pt is not None:
                    fmt.SpaceAfterAuto = False
                    fmt.SpaceAfter = after_pt
                return {'start': int(rng.Start), 'end': int(rng.End),
                        'paragraph_count': int(rng.Paragraphs.Count),
                        'line_spacing_rule': int(fmt.LineSpacingRule),
                        'line_spacing_pt': float(fmt.LineSpacing)}
            return execute
        return self.layout_write(document_id, 'paragraph spacing', request_id, [target_ref, expected_text, rule, value, before_pt, after_pt], prepare, track_changes)

    def header_object(self, doc, section_index, kind, variant):
        if not 1 <= section_index <= int(doc.Sections.Count) or kind not in {'header', 'footer'} or variant not in {'primary', 'first_page', 'even_pages'}:
            raise WordError('INVALID_ARGUMENT', '页眉页脚节号或类型无效。')
        section = doc.Sections.Item(section_index)
        collection = section.Headers if kind == 'header' else section.Footers
        return collection.Item({'primary': 1, 'first_page': 2, 'even_pages': 3}[variant])

    def header_state(self, spec):
        doc, section_index, kind, variant = spec
        states = []
        for i in range(1, int(doc.Sections.Count) + 1):
            hf = self.header_object(doc, i, kind, variant)
            exists = bool(hf.Exists)
            states.append({'exists': exists, 'linked': bool(hf.LinkToPrevious) if i > 1 else False,
                           'text': str(hf.Range.Text) if exists else '',
                           'fields': [str(f.Code.Text) for f in hf.Range.Fields] if exists else [],
                           'shapes': int(hf.Shapes.Count) if exists else 0,
                           'inline_shapes': int(hf.Range.InlineShapes.Count) if exists else 0,
                           'tables': int(hf.Range.Tables.Count) if exists else 0,
                           'section': self.section_state(doc.Sections.Item(i))})
        return states

    def read_header_footer(self, document_id, section_index=1, kind='header', variant='primary'):
        doc = self.document(document_id)
        self.header_object(doc, section_index, kind, variant)
        spec = (doc, section_index, kind, variant)
        states = self.header_state(spec)
        return {'ok': True, 'document_id': document_id, 'section_index': section_index, 'kind': kind, 'variant': variant,
                **states[section_index - 1], 'header_footer_ref': self.remember_layout(document_id, 'header_footer', spec, states),
                'following_section_linked': section_index < len(states) and states[section_index]['linked']}

    def page_numbers_state(self, spec):
        doc, index, variant = spec
        footer = self.header_object(doc,index,'footer',variant)
        count = int(footer.PageNumbers.Count)
        rng = footer.Range
        text = str(rng.Text or '')
        fields = [str(field.Code.Text).strip() for field in rng.Fields]
        page_only = (
            len(fields) == 1 and fields[0].upper().split()[:1] == ['PAGE']
            and not rng.Tables.Count and not rng.InlineShapes.Count and not footer.Shapes.Count
            and text.strip() == str(rng.Fields.Item(1).Result.Text).strip()
        )
        empty = not text.strip() and not fields and not rng.Tables.Count and not rng.InlineShapes.Count and not footer.Shapes.Count
        next_linked = index < doc.Sections.Count and bool(self.header_object(doc,index+1,'footer',variant).LinkToPrevious)
        state = {'count':count,'section_linked':index>1 and bool(footer.LinkToPrevious),
                 'following_section_linked':next_linked,'editable':bool(page_only or empty),
                 'field_codes':fields,'footer_preview':text.strip()[:120],
                 'different_first_page':bool(doc.Sections.Item(index).PageSetup.DifferentFirstPageHeaderFooter),
                 'different_odd_even':bool(doc.Sections.Item(index).PageSetup.OddAndEvenPagesHeaderFooter)}
        if page_only or count:
            numbers = footer.PageNumbers
            state.update(number_style=int(numbers.NumberStyle),
                         restart=bool(numbers.RestartNumberingAtSection),
                         starting_number=int(numbers.StartingNumber))
        if page_only:
            number = rng.Fields.Item(1).Result
            state.update(font_name=str(number.Font.NameAscii),font_size=float(number.Font.Size),
                         alignment=int(number.ParagraphFormat.Alignment))
        return state

    def read_page_numbers(self, document_id, section_index=1, variant='primary'):
        doc = self.document(document_id)
        spec = (doc,section_index,variant)
        state = self.page_numbers_state(spec)
        return {'ok':True,'section_index':section_index,'variant':variant,**state,
                'page_number_ref':self.remember_layout(document_id,'page_number',spec,state)}

    def set_page_numbers(self, document_id, page_number_ref, request_id, number_style,
                         restart, starting_number, font_name, font_size, alignment, affect_linked_sections):
        styles = {'arabic':0,'roman_upper':1,'roman_lower':2}
        alignments = {'left':0,'center':1,'right':2}
        payload = [page_number_ref,number_style,restart,starting_number,font_name,font_size,alignment,affect_linked_sections]
        def prepare(doc):
            spec = self.layout_target(document_id,page_number_ref,'page_number',self.page_numbers_state)
            _, index, variant = spec
            current = self.page_numbers_state(spec)
            if not current['editable']:
                raise WordError('UNSUPPORTED_STRUCTURE','页脚含其他内容，自动格式化页码可能影响邻近内容。')
            if current['following_section_linked'] and not affect_linked_sections:
                raise WordError('LINKED_SECTIONS','下节页脚链接到本节，需要用户明确允许影响链接节。')
            def execute():
                footer = self.header_object(doc,index,'footer',variant)
                setup = doc.Sections.Item(index).PageSetup
                if variant == 'first_page':
                    setup.DifferentFirstPageHeaderFooter = True
                if variant == 'even_pages':
                    setup.OddAndEvenPagesHeaderFooter = True
                if index > 1:
                    footer.LinkToPrevious = False
                footer.Exists = True
                numbers = footer.PageNumbers
                if not any(code.split()[0].upper() == 'PAGE' for code in current['field_codes'] if code):
                    numbers.Add(alignments[alignment])
                numbers.NumberStyle = styles[number_style]
                numbers.RestartNumberingAtSection = restart
                if restart:
                    numbers.StartingNumber = starting_number
                field = next(f for f in footer.Range.Fields if str(f.Code.Text).upper().split()[:1] == ['PAGE'])
                field.Result.Font.Name = font_name
                field.Result.Font.NameAscii = font_name
                field.Result.Font.Size = font_size
                field.Result.ParagraphFormat.Alignment = alignments[alignment]
                actual = self.page_numbers_state(spec)
                if not (actual.get('number_style') == styles[number_style] and actual.get('restart') == restart
                        and (not restart or actual.get('starting_number') == starting_number)
                        and actual.get('font_name') == font_name and actual.get('font_size') == font_size
                        and actual.get('alignment') == alignments[alignment]):
                    raise WordError('PARTIAL_APPLY','Office 未能回读验证全部页码属性。')
                return actual
            return execute
        return self.layout_write(document_id,'page numbering',request_id,payload,prepare)

    def set_header_footer(self, document_id, header_footer_ref, expected_text, text, request_id, alignment=None, affect_linked_sections=False):
        def prepare(doc):
            spec = self.layout_target(document_id, header_footer_ref, 'header_footer', self.header_state)
            _, index, kind, variant = spec
            state = self.header_state(spec)
            current = state[index - 1]
            if current['text'] != expected_text:
                raise WordError('STALE_TARGET', '页眉页脚原文不匹配。')
            if current['fields'] or current['shapes'] or current['inline_shapes'] or current['tables']:
                raise WordError('UNSUPPORTED_STRUCTURE', '此页眉页脚包含域、图片或表格，不能用纯文字替换，以免丢失页码等对象。')
            if index < len(state) and state[index]['linked'] and not affect_linked_sections:
                raise WordError('LINKED_SECTIONS', '后续节链接到当前页眉页脚；需明确允许影响后续链接节。')
            if alignment not in {None, 'left', 'center', 'right'}:
                raise WordError('INVALID_ARGUMENT', '页眉页脚对齐方式无效。')
            if any(ord(c) < 32 and c not in '\r\n\t' for c in text):
                raise WordError('INVALID_ARGUMENT', '文字含不支持的控制字符。')
            def execute():
                hf = self.header_object(doc, index, kind, variant)
                if index > 1:
                    hf.LinkToPrevious = False
                p = doc.Sections.Item(index).PageSetup
                if variant == 'first_page': p.DifferentFirstPageHeaderFooter = True
                if variant == 'even_pages': p.OddAndEvenPagesHeaderFooter = True
                hf.Exists = True
                hf.Range.Text = text.replace('\r\n', '\r').replace('\n', '\r')
                if alignment is not None:
                    hf.Range.ParagraphFormat.Alignment = {'left': 0, 'center': 1, 'right': 2}[alignment]
                return {'linked_previous': False, 'may_affect_following_sections': affect_linked_sections}
            return execute
        return self.layout_write(document_id, 'header footer', request_id, [header_footer_ref, expected_text, text, alignment, affect_linked_sections], prepare)

    def insert_image(self, document_id, target_ref, expected_text, image_path, request_id, width_cm=None, height_cm=None, alt_text=''):
        path = Path(image_path)
        def prepare(doc):
            rng = self.target(document_id, target_ref, expected_text)
            if int(rng.Start) != int(rng.End):
                raise WordError('INVALID_RANGE', '插入图片需要空光标，避免替换已有文字。')
            if not path.is_absolute() or not path.is_file() or path.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff'}:
                raise WordError('INVALID_PATH', '请提供本机已存在的 PNG/JPEG/BMP/GIF/TIFF 图片绝对路径。')
            if path.stat().st_size > 50 * 1024 * 1024:
                raise WordError('INVALID_ARGUMENT', '图片不能超过 50 MB。')
            if width_cm is not None and height_cm is not None:
                raise WordError('INVALID_ARGUMENT', '指定宽或高其中之一，图片将保持纵横比。')
            if any(v is not None and not 0 < v <= 50 for v in [width_cm, height_cm]):
                raise WordError('INVALID_ARGUMENT', '图片尺寸须为 0 到 50 厘米。')
            # Copy before mutation so Word embeds precisely the inspected local bytes.
            data = path.read_bytes()
            def execute():
                import tempfile
                with tempfile.TemporaryDirectory(prefix='ycore-image-') as directory:
                    copy = Path(directory) / ('image' + path.suffix)
                    copy.write_bytes(data)
                    picture = rng.InlineShapes.AddPicture(str(copy), False, True, rng)
                    picture.LockAspectRatio = -1
                    if width_cm is not None: picture.Width = width_cm * 72 / 2.54
                    if height_cm is not None: picture.Height = height_cm * 72 / 2.54
                    picture.AlternativeText = alt_text
                    return {'width_pt': float(picture.Width), 'height_pt': float(picture.Height), 'embedded': True,
                            'image_sha256': hashlib.sha256(data).hexdigest()}
            return execute
        return self.layout_write(document_id, 'insert image', request_id, [target_ref, expected_text, image_path, width_cm, height_cm, alt_text], prepare)

    def toc_state(self, toc):
        return {'start': int(toc.Range.Start), 'end': int(toc.Range.End), 'text': str(toc.Range.Text),
                'fields': [str(f.Code.Text) for f in toc.Range.Fields], 'upper_level': int(toc.UpperHeadingLevel), 'lower_level': int(toc.LowerHeadingLevel)}

    def list_tocs(self, document_id):
        doc = self.document(document_id)
        return {'ok': True, 'document_id': document_id, 'tables_of_contents': [
            {'index': i, **self.toc_state(doc.TablesOfContents.Item(i)),
             'toc_ref': self.remember_layout(document_id, 'toc', doc.TablesOfContents.Item(i), self.toc_state(doc.TablesOfContents.Item(i)))}
            for i in range(1, int(doc.TablesOfContents.Count) + 1)]}

    def update_toc(self, document_id, toc_ref, request_id, page_numbers_only=False):
        def prepare(doc):
            toc = self.layout_target(document_id, toc_ref, 'toc', self.toc_state)
            def execute():
                if page_numbers_only:
                    doc.Repaginate()
                    toc.UpdatePageNumbers()
                else:
                    toc.Update()
            return execute
        return self.layout_write(document_id, 'update toc', request_id, [toc_ref, page_numbers_only], prepare)

    def table_state(self, table):
        return {'start': int(table.Range.Start), 'end': int(table.Range.End),
                'cells': [(int(c.RowIndex), int(c.ColumnIndex), int(c.Range.Start), int(c.Range.End), str(c.Range.Text)) for c in table.Range.Cells]}

    def regular_table(self, document_id, table_ref):
        table = self.layout_target(document_id, table_ref, 'table', self.table_state)
        try:
            rows, columns = int(table.Rows.Count), int(table.Columns.Count)
            positions = [(int(c.RowIndex), int(c.ColumnIndex)) for c in table.Range.Cells]
            if positions != [(r, c) for r in range(1, rows + 1) for c in range(1, columns + 1)] or int(table.NestingLevel) != 1:
                raise ValueError()
        except Exception:
            raise WordError('UNSUPPORTED_STRUCTURE', '结构修改仅支持未合并、未嵌套的规则表格；请在 Word 中处理复杂表格。') from None
        return table, rows, columns

    def edit_table_structure(self, document_id, table_ref, axis, action, index, count, request_id):
        def prepare(doc):
            table, rows, columns = self.regular_table(document_id, table_ref)
            if axis not in {'row', 'column'} or action not in {'insert', 'delete'} or not 1 <= count <= 30:
                raise WordError('INVALID_ARGUMENT', '表格操作参数无效。')
            total = rows if axis == 'row' else columns
            if not 1 <= index <= total + (action == 'insert') or (action == 'delete' and (index + count - 1 > total or count >= total)):
                raise WordError('INVALID_ARGUMENT', '表格行列范围无效；不能删除全部行或列。')
            if action == 'insert' and ((axis == 'column' and columns + count > 63) or (axis == 'row' and rows + count > 10000)):
                raise WordError('INVALID_ARGUMENT', '新增后行列数量超出支持范围。')
            def execute():
                collection = table.Rows if axis == 'row' else table.Columns
                for _ in range(count):
                    if action == 'delete': collection.Item(index).Delete()
                    elif index <= int(collection.Count): collection.Add(collection.Item(index))
                    else: collection.Add()
                return {'axis': axis, 'action': action, 'index': index, 'count': count}
            return execute
        return self.layout_write(document_id, 'table structure', request_id, [table_ref, axis, action, index, count], prepare)

    def merge_table_cells(self, document_id, table_ref, start_row, start_column, end_row, end_column, request_id):
        def prepare(doc):
            table, rows, columns = self.regular_table(document_id, table_ref)
            if not (1 <= start_row <= end_row <= rows and 1 <= start_column <= end_column <= columns) or (start_row, start_column) == (end_row, end_column):
                raise WordError('INVALID_ARGUMENT', '请选择至少两个单元格组成的矩形范围。')
            def execute():
                table.Cell(start_row, start_column).Merge(table.Cell(end_row, end_column))
                return {'merged_cells': (end_row - start_row + 1) * (end_column - start_column + 1)}
            return execute
        return self.layout_write(document_id, 'merge cells', request_id, [table_ref, start_row, start_column, end_row, end_column], prepare)
