"""Compare equivalent range-based and grouped formatting on disposable Office documents."""
import argparse
import json
import statistics
from pathlib import Path
from time import perf_counter
from uuid import uuid4

import pythoncom
import win32com.client
from ycore_word_mcp.word import WordBackend


def fixture(app):
    doc = app.Documents.Add()
    sections = []
    for chapter in range(1, 6):
        sections.append(f"{chapter} 光学测量\r")
        for index in range(22):
            phrase = f"第{chapter}章第{index}段：实验记录样品响应、条件及仪器参数。原始记录保留单位和误差范围。"
            sections.append(phrase * 6 + "\r")
    doc.Content.Text = "".join(sections)
    doc.Content.Style = doc.Styles.Item(-1)
    doc.Content.Font.Size = 12
    doc.Content.ParagraphFormat.LineSpacingRule = 0
    headings = list(range(1, 116, 23))
    for index in headings:
        doc.Paragraphs.Item(index).Range.Style = doc.Styles.Item(-2)
    return doc, headings


def trial(app, backend, optimized):
    doc, headings = fixture(app)
    application_id = backend.identity(doc)
    backend.refresh()
    ident = next(key for key, (identity, _) in backend.documents.items() if identity == application_id)
    text = str(doc.Content.Text)
    calls, timing = {}, {}

    def step(name, operation, *args):
        started = perf_counter()
        try:
            return operation(*args)
        finally:
            calls[name] = calls.get(name, 0) + 1
            timing[name] = timing.get(name, 0.0) + (perf_counter() - started) * 1000

    try:
        started = perf_counter()
        if optimized:
            rules = [
                {"label":"一级标题","outline_level":1,"properties":{"font_size":16}},
                {"label":"正文","outline_level":10,"properties":{"line_rule":"double"}},
            ]
            audit = step("audit", backend.audit_format, ident, rules, [], True)
            step("approval_preview",backend.inspect_format_plan,ident,audit["plan_ref"])
            result = step("apply_verify",backend.apply_format_plan,ident,audit["plan_ref"],uuid4().hex,True)
            assert result["count"] == 115
        else:
            body = [i for i in range(1,116) if i not in headings]
            for indices, properties in [(headings,{"font_size":16}),(body[:100],{"rule":"double"}),(body[100:],{"rule":"double"})]:
                structure = step("structure",backend.read_structure,ident,1,100)
                plan = step("prepare",backend.prepare_format_batch,ident,indices,properties,structure["fingerprint"])
                step("approval_preview",backend.inspect_format_batch,ident,plan["batch_ref"])
                result = step("apply_verify",backend.apply_format_batch,ident,plan["batch_ref"],uuid4().hex,True)
                assert result["count"] == len(indices)
        elapsed = (perf_counter() - started) * 1000
        assert str(doc.Content.Text) == text
        assert doc.Revisions.Count > 0
        for index in range(1,116):
            para = doc.Paragraphs.Item(index)
            if index in headings:
                assert float(para.Range.Font.Size) == 16
            else:
                assert int(para.Format.LineSpacingRule) == 2
        return {"mode":"grouped" if optimized else "legacy_batch","characters":len(text),
                "elapsed_ms":round(elapsed,2),"calls":calls,"phase_ms":{k:round(v,2) for k,v in timing.items()}}
    finally:
        doc.Close(0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds",type=int,default=3)
    parser.add_argument("--output",type=Path)
    args = parser.parse_args()
    pythoncom.CoInitialize()
    app = win32com.client.DispatchEx("Word.Application")
    keeper = app.Documents.Add()
    backend = WordBackend()
    try:
        # Alternate order to balance Office warm-up and local load.
        results = [trial(app,backend,optimized) for i in range(args.rounds) for optimized in (bool(i%2),not bool(i%2))]
        medians = {mode:statistics.median(r["elapsed_ms"] for r in results if r["mode"]==mode) for mode in ("legacy_batch","grouped")}
        report = {"results":results,"median_ms":medians,
                  "faster_percent":round(100*(1-medians["grouped"]/medians["legacy_batch"]),2)}
        encoded = json.dumps(report,ensure_ascii=False,indent=2)
        if args.output:
            args.output.write_text(encoded,encoding="utf-8")
        print(encoded)
    finally:
        backend.close()
        try:
            app.Quit(0)
        except (AttributeError,pythoncom.com_error):
            # Some WPS versions close their automation server with its final document.
            pass
        pythoncom.CoUninitialize()


if __name__ == "__main__":
    main()
