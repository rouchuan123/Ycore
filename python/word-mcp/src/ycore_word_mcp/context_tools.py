"""Live document projections. References never survive a document change or restart."""
import math
import re
import os
import json
from pathlib import Path
from collections import Counter, defaultdict
from uuid import uuid4
from .errors import WordError
from .layout import digest


def terms(text):
    result = re.findall(r'[a-z0-9]+', text.lower())
    for word in re.findall(r'[\u3400-\u9fff]+', text):
        result.extend(word[i:i+2] for i in range(max(1, len(word)-1)))
    return result


def rank_rows(rows, query):
    counters = [Counter(terms(row['text'])) for row in rows]
    postings = defaultdict(list)
    for i, counter in enumerate(counters):
        for term in counter:
            postings[term].append(i)
    avg = sum(sum(c.values()) for c in counters) / max(1, len(rows)) or 1
    scores = defaultdict(float)
    for term in set(terms(query)):
        hits = postings[term]
        idf = math.log(1 + (len(rows)-len(hits)+.5)/(len(hits)+.5))
        for i in hits:
            tf = counters[i][term]
            scores[i] += idf * tf * 2.2 / (tf + 1.2 * (.25 + .75 * sum(counters[i].values()) / avg))
    return sorted(scores, key=lambda i: (-scores[i], rows[i]['start']))


class ContextTools:
    def structure_revision(self, doc):
        """Use live formatted content when the Office host can serialize it."""
        try:
            xml = doc.Content.WordOpenXML
            if isinstance(xml, str) and '</w:document>' in xml:
                return digest(xml)
        except Exception:
            pass
        return None

    def structure_rows(self, doc):
        rows, path = [], []
        for index, p in enumerate(doc.Content.Paragraphs, 1):
            r = p.Range
            text = str(r.Text or '')
            level = int(p.OutlineLevel)
            font = r.Font
            formatting = p.Format
            style = r.Style
            size = float(font.Size)
            bold = int(font.Bold)
            heading = 1 <= level <= 9
            if heading:
                path = [x for x in path if x[0] < level] + [(level, text.strip()[:120])]
            candidate = not heading and (bool(re.match(r'^\s*(\d+(?:\.\d+)*[\s、.]|第.{1,12}[章节])', text)) or (len(text.strip()) < 100 and (bold == -1 or 14 <= size <= 72)))
            rows.append({'index': index, 'start': int(r.Start), 'end': int(r.End), 'text': text,
                         'style': str(style.NameLocal) if style is not None else None, 'outline_level': level,
                         'kind': 'heading' if heading else 'candidate' if candidate else 'paragraph',
                         'section_path': [x[1] for x in path], 'in_table': bool(r.Information(12)),
                         'font_name': str(font.NameFarEast), 'font_size': size,
                         'bold':bold,'italic':int(font.Italic),'alignment':int(formatting.Alignment),
                         'line_spacing_rule': int(formatting.LineSpacingRule), 'line_spacing_pt': float(formatting.LineSpacing),
                         'before_pt': float(formatting.SpaceBefore), 'after_pt': float(formatting.SpaceAfter)})
        return rows

    def context_snapshot(self, document_id, session_key=None):
        doc = self.document(document_id)
        rows = self.structure_rows(doc)
        # Detect concurrent text changes while enumerating COM paragraphs.
        if ''.join(r['text'] for r in rows) != str(doc.Content.Text):
            raise WordError('DOCUMENT_CHANGED', '读取期间文档变化，请重新读取。')
        fingerprint = digest(rows)
        if session_key and re.fullmatch(r'[a-zA-Z0-9_-]{1,100}',session_key) and os.environ.get('YCORE_CONTEXT_DATA_DIR'):
            directory=Path(os.environ['YCORE_CONTEXT_DATA_DIR'])/'context'/session_key/'index'
            key=digest(document_id)
            if not hasattr(self,'context_index_fingerprints'): self.context_index_fingerprints={}
            if self.context_index_fingerprints.get((session_key,key)) != fingerprint:
                try:
                    directory.mkdir(parents=True,exist_ok=True)
                    target=directory/(key+'.json');temp=directory/(key+'.'+uuid4().hex+'.tmp')
                    temp.write_text(json.dumps({'version':1,'document_id':document_id,'fingerprint':fingerprint,'rows':rows},ensure_ascii=False),encoding='utf8')
                    os.replace(temp,target)
                    self.context_index_fingerprints[(session_key,key)]=fingerprint
                except OSError:
                    pass  # Persistence is optional; this result still comes from live Word.
        return doc, rows, fingerprint

    def read_structure(self, document_id, start_paragraph=1, limit=100, session_key=None, outline_level=None,
                       snapshot_key=None, refresh_snapshot=False):
        if outline_level is not None:
            doc = self.document(document_id)
            headings = []
            next_start = None
            for index, paragraph in enumerate(doc.Content.Paragraphs, 1):
                if index < start_paragraph or int(paragraph.OutlineLevel) != outline_level:
                    continue
                if len(headings) == limit:
                    next_start = index
                    break
                rng = paragraph.Range
                headings.append({'index':index, 'outline_level':outline_level, **self.range_data(document_id,rng)})
            return {'ok':True,'document_id':document_id,'headings':headings,'next_start':next_start,'coverage':'confirmed_main_body_headings'}
        key = (document_id, session_key, snapshot_key)
        cache = getattr(self, 'structure_pages', None)
        if cache is None:
            self.structure_pages = cache = {}
        # The small read used by review validity checks always scans live.
        revision = self.structure_revision(self.document(document_id)) if not snapshot_key and session_key and limit > 1 else None
        previous = cache.get(key)
        reuse_snapshot = snapshot_key and not refresh_snapshot
        reuse_live_page = revision is not None and start_paragraph > 1 and previous and previous[0] == revision
        if previous and (reuse_snapshot or reuse_live_page):
            _, rows, fingerprint = previous
        else:
            doc, rows, fingerprint = self.context_snapshot(document_id,session_key)
            if snapshot_key or (revision is not None and self.structure_revision(doc) == revision):
                if key not in cache and len(cache) >= 4:
                    cache.pop(next(iter(cache)))
                cache[key] = (revision, rows, fingerprint)
        selected = rows[start_paragraph-1:start_paragraph-1+limit]
        formats, paths, paragraphs = {}, {}, []
        for row in selected:
            fmt={k:row[k] for k in ('style','outline_level','font_name','font_size','bold','italic','alignment','line_spacing_rule','line_spacing_pt','before_pt','after_pt')}
            format_id='f_'+digest(fmt)[:12];formats[format_id]=fmt
            path_id='s_'+digest(row['section_path'])[:12];paths[path_id]=row['section_path']
            paragraphs.append({k:row[k] for k in ('index','start','end','kind','in_table')})
            paragraphs[-1].update(format_id=format_id,section_id=path_id,preview=row['text'][:40])
        return {'ok': True, 'document_id': document_id, 'fingerprint': fingerprint,
                'paragraph_count': len(rows), 'paragraphs': paragraphs,'formats':formats,'section_paths':paths,
                'next_start': start_paragraph+limit if start_paragraph+limit <= len(rows) else None,
                'coverage': 'main_body_only'}

    def search_content(self, document_id, query, offset=0, limit=8, exact=False, section_path=None, style=None,session_key=None):
        _, rows, fingerprint = self.context_snapshot(document_id,session_key)
        rows = [r for r in rows if (not section_path or section_path == r['section_path'][:len(section_path)]) and (not style or r['style'] == style)]
        indices = [i for i,r in enumerate(rows) if query in r['text']] if exact else rank_rows(rows, query)
        results = []
        for i in indices[offset:offset+limit]:
            row = rows[i]
            results.append({k:row[k] for k in ('index','start','end','section_path','style')})
            results[-1]['preview'] = row['text'][:240]
        return {'ok':True,'document_id':document_id,'fingerprint':fingerprint,'matches':results,
                'total_matches':len(indices),'next_offset':offset+limit if offset+limit<len(indices) else None,
                'coverage':'ranked_matches_not_full_review','no_match_is_not_absence':True}

    def read_section(self, document_id, start_paragraph, max_chars=10000):
        doc, rows, fingerprint = self.context_snapshot(document_id)
        if not 1 <= start_paragraph <= len(rows):
            raise WordError('INVALID_RANGE', '段落位置无效。')
        row = rows[start_paragraph-1]
        end = row['end']
        if row['kind'] == 'heading':
            end = int(doc.Content.End)
            for following in rows[start_paragraph:]:
                if following['kind'] == 'heading' and following['outline_level'] <= row['outline_level']:
                    end = following['start']; break
        result = self.read_content(document_id, row['start'], min(max_chars, end-row['start']))
        result.update(section_end=end, next_start=result['end'] if result['end'] < end else None, truncated=result['end'] < end, fingerprint=fingerprint)
        return result

    def prepare_format_batch(self, document_id, paragraph_indices, properties, expected_fingerprint=None):
        doc, rows, fingerprint = self.context_snapshot(document_id)
        if expected_fingerprint is not None and expected_fingerprint != fingerprint:
            raise WordError('STALE_TARGET','结构读取后文档已变化，请重新读取结构再选择段落。')
        if not paragraph_indices or len(paragraph_indices)>100 or len(set(paragraph_indices)) != len(paragraph_indices) or any(isinstance(i,bool) or not isinstance(i,int) for i in paragraph_indices):
            raise WordError('INVALID_ARGUMENT','每批需指定 1 至 100 个不重复段落。')
        if any(i<1 or i>len(rows) for i in paragraph_indices):
            raise WordError('INVALID_RANGE','段落不存在。')
        selected = [rows[i-1] for i in paragraph_indices]
        if any(r['in_table'] for r in selected):
            raise WordError('INVALID_RANGE','批量排版暂不接受表格内段落，请使用表格工具。')
        allowed = {'style','font_name','font_size','rule','before_pt','after_pt'}
        if not properties or set(properties)-allowed:
            raise WordError('INVALID_ARGUMENT','批量格式字段无效。')
        if properties.get('style'):
            try: doc.Styles.Item(properties['style'])
            except Exception as e: raise WordError('STYLE_NOT_FOUND','样式不存在。') from e
        if properties.get('rule') not in (None,'single','one_and_half','double'):
            raise WordError('INVALID_ARGUMENT','批量行距只接受单倍、1.5 倍、双倍。')
        for key, lo, hi in [('font_size',1,1638),('before_pt',0,1584),('after_pt',0,1584)]:
            if key in properties and (isinstance(properties[key],bool) or not isinstance(properties[key],(int,float)) or not lo<=properties[key]<=hi):
                raise WordError('INVALID_ARGUMENT',key+' 超出范围。')
        for key in ('style','font_name'):
            if key in properties and (not isinstance(properties[key],str) or not 1<=len(properties[key])<=255):
                raise WordError('INVALID_ARGUMENT',key+' 无效。')
        if not hasattr(self,'format_batches'): self.format_batches = {}
        if len(self.format_batches)>=100: self.format_batches.pop(next(iter(self.format_batches)))
        ref = 'batch_'+uuid4().hex
        self.format_batches[ref] = {'document_id':document_id,'fingerprint':fingerprint,'indices':paragraph_indices,'properties':properties}
        return {'ok':True,'batch_ref':ref,'document_id':document_id,'count':len(selected),'properties':properties,
                'targets':[{'index':r['index'],'start':r['start'],'end':r['end'],'preview':r['text'][:24]} for r in selected]}

    def inspect_format_batch(self, document_id, batch_ref):
        entry = getattr(self,'format_batches',{}).get(batch_ref)
        if not entry or entry['document_id'] != document_id:
            raise WordError('STALE_TARGET','批量引用失效，请重新准备。')
        _,rows,fingerprint = self.context_snapshot(document_id)
        if fingerprint != entry['fingerprint']:
            raise WordError('STALE_TARGET','文档文字、结构或格式变化，请重新准备整批操作。')
        return {'count':len(entry['indices']),'properties':entry['properties'],
                'targets':[{'index':i,'start':rows[i-1]['start'],'end':rows[i-1]['end'],'preview':rows[i-1]['text'][:80]} for i in entry['indices']]}

    def apply_format_batch(self, document_id, batch_ref, request_id, track_changes=True):
        def prepare(doc):
            self.inspect_format_batch(document_id,batch_ref)
            entry = self.format_batches[batch_ref]
            props = entry['properties']
            ranges = [(i,doc.Content.Paragraphs.Item(i).Range.Duplicate) for i in entry['indices']]
            def execute():
                results = []
                for i,r in ranges:
                    try:
                        if 'style' in props: r.Style = doc.Styles.Item(props['style'])
                        if 'font_name' in props: r.Font.Name = props['font_name']; r.Font.NameFarEast = props['font_name']
                        if 'font_size' in props: r.Font.Size = props['font_size']
                        if 'rule' in props: r.ParagraphFormat.LineSpacingRule = {'single':0,'one_and_half':1,'double':2}[props['rule']]
                        if 'before_pt' in props: r.ParagraphFormat.SpaceBefore = props['before_pt']
                        if 'after_pt' in props: r.ParagraphFormat.SpaceAfter = props['after_pt']
                        actual = {'font_size':float(r.Font.Size),'font_name':str(r.Font.NameFarEast),'style':str(r.Style.NameLocal),
                                  'rule':int(r.ParagraphFormat.LineSpacingRule),'before_pt':float(r.ParagraphFormat.SpaceBefore),'after_pt':float(r.ParagraphFormat.SpaceAfter)}
                        verified = all(actual[k] == ({'single':0,'one_and_half':1,'double':2}[v] if k=='rule' else v) for k,v in props.items())
                        results.append({'index':i,'status':'verified' if verified else 'verification_failed','actual':actual})
                        if not verified: raise RuntimeError('format verification failed')
                    except Exception as error:
                        if not results or results[-1]['index'] != i:
                            results.append({'index':i,'status':'unknown'})
                        completed={r['index'] for r in results}
                        results.extend({'index':remaining,'status':'not_started'} for remaining,_ in ranges if remaining not in completed)
                        failed = WordError('PARTIAL_APPLY','批量操作部分执行或验证失败，请检查 Word，勿重试。')
                        failed.results = results
                        raise failed from error
                return {'tracked':track_changes,'results':results,'count':len(results)}
            return execute
        return self.layout_write(document_id,'format_batch',request_id,[batch_ref],prepare,track_changes)
