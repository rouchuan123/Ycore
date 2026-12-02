from ycore_word_mcp.context_tools import rank_rows, terms
from ycore_word_mcp.context_tools import ContextTools
from ycore_word_mcp.errors import WordError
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
