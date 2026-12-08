from ycore_word_mcp.context_tools import rank_rows, terms
from ycore_word_mcp.context_tools import ContextTools
from ycore_word_mcp.errors import WordError
from ycore_word_mcp.format_plan import FormatPlanTools
import pytest
from types import SimpleNamespace


def test_chinese_bigrams_and_exact_topic_ranking():
    assert terms('光学实验') == ['光学','学实','实验']
    rows = [{'text':'本文研究光学实验方法','start':0},{'text':'财务分析与收入','start':20}]
    assert rank_rows(rows,'光学实验')[0] == 0
    assert rank_rows(rows,'火星地貌') == []


def test_duplicate_results_keep_distinct_positions():
    rows = [{'text':'实验方法','start':20},{'text':'实验方法','start':10}]
    assert rank_rows(rows,'实验方法') == [1,0]


def test_structure_snapshot_reuses_one_scan_for_pages_and_can_refresh():
    backend = ContextTools()
    scans = 0
    rows = [
        dict.fromkeys(('style','outline_level','font_name','font_size','bold','italic','alignment',
                       'line_spacing_rule','line_spacing_pt','before_pt','after_pt'),
                      None) | {'index': i, 'start': i-1, 'end': i, 'kind': 'paragraph',
                               'in_table': False, 'text': '段', 'section_path': []}
        for i in range(1, 4)
    ]

    def snapshot(document_id, session_key):
        nonlocal scans
        scans += 1
        return object(), rows, f'fingerprint-{scans}'

    def unexpected_revision(doc):
        pytest.fail('Snapshot pagination must not query Word again')

    backend.context_snapshot = snapshot
    backend.structure_revision = unexpected_revision
    args = {'session_key': 'session', 'snapshot_key': 'run'}
    first = backend.read_structure('doc', limit=2, **args)
    last = backend.read_structure('doc', start_paragraph=first['next_start'], limit=2, **args)
    repeated = backend.read_structure('doc', limit=2, **args)

    assert scans == 1
    assert last['paragraphs'][0]['index'] == 3
    assert first['fingerprint'] == last['fingerprint']
    assert repeated == first

    fresh = backend.read_structure('doc', refresh_snapshot=True, **args)
    assert fresh['fingerprint'] != first['fingerprint']
    live = backend.read_structure('doc', limit=1, session_key='session')
    assert live['fingerprint'] != fresh['fingerprint']
    next_run = backend.read_structure('doc', session_key='session', snapshot_key='next')
    assert next_run['fingerprint'] != fresh['fingerprint']
    assert scans == 4


def test_format_map_reads_once_for_each_run_and_paginates_the_same_snapshot():
    backend = FormatPlanTools()
    scans = []

    def scan(document_id):
        scans.append(document_id)
        return {"ok": True, "paragraph_count": len(scans),
                "groups": [{"start": 1}, {"start": 2}],
                "anchors": [{"paragraph": 1}, {"paragraph": 2}, {"paragraph": 3}]}

    backend.format_map_snapshot = scan
    first = backend.read_format_map("doc", limit=1, snapshot_key="run")
    later = backend.read_format_map("doc", offset=first["next_offset"], limit=2, snapshot_key="run")
    assert backend.read_format_map("doc", limit=1, snapshot_key="run") == first
    assert scans == ["doc"]
    assert later["groups"] == [{"start": 2}]
    assert later["anchors"] == [{"paragraph": 2}, {"paragraph": 3}]
    assert later["next_offset"] is None
    assert backend.read_format_map("doc", snapshot_key="run", refresh_snapshot=True)["paragraph_count"] == 2
    assert backend.read_format_map("doc", snapshot_key="next-run")["paragraph_count"] == 3
    assert backend.read_format_map("doc")["paragraph_count"] == 4


def test_prepare_rejects_ambiguous_and_unsupported_targets_before_write():
    backend=ContextTools()
    rows=[{'text':'正文','index':1,'start':0,'end':3,'in_table':False}]
    backend.context_snapshot=lambda document_id:(object(),rows,'fingerprint')
    with pytest.raises(WordError):backend.prepare_format_batch('doc',[1],{'rule':'double'},expected_fingerprint='old-structure')
    for indices,properties in [([],{'font_size':12}),([1,1],{'font_size':12}),([2],{'rule':'double'}),([1],{'font_size':float('nan')}),([1],{'unexpected':1}),([1],{'rule':'bad'})]:
        with pytest.raises(WordError):backend.prepare_format_batch('doc',indices,properties)
    rows[0]['in_table']=True
    with pytest.raises(WordError):backend.prepare_format_batch('doc',[1],{'rule':'double'})


def test_partial_batch_reports_verified_unknown_and_not_started():
    class BrokenFont:
        @property
        def Size(self): return 12
        @Size.setter
        def Size(self, value): raise RuntimeError('simulated COM failure')
    ranges=[]
    for i in range(3):
        ranges.append(SimpleNamespace(Font=BrokenFont() if i==1 else SimpleNamespace(Size=12,NameFarEast='宋体'),
            Style=SimpleNamespace(NameLocal='正文'),ParagraphFormat=SimpleNamespace(LineSpacingRule=0,SpaceBefore=0,SpaceAfter=0)))
    doc=SimpleNamespace(Content=SimpleNamespace(Paragraphs=SimpleNamespace(Item=lambda i:SimpleNamespace(Range=SimpleNamespace(Duplicate=ranges[i-1])))))
    backend=ContextTools()
    backend.format_batches={'batch':{'indices':[1,2,3],'properties':{'font_size':14}}}
    backend.inspect_format_batch=lambda *args:None
    backend.layout_write=lambda document_id,name,request_id,refs,prepare,track:prepare(doc)()
    with pytest.raises(WordError) as failure:backend.apply_format_batch('doc','batch','request',True)
    assert failure.value.code=='PARTIAL_APPLY'
    assert [r['status'] for r in failure.value.results]==['verified','unknown','not_started']
    assert ranges[0].Font.Size==14 and ranges[2].Font.Size==12
