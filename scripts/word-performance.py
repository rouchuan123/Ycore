"""Run after build-word.ps1 -HostOnly -Probe in an isolated Word process."""
import json, time, sys
import runpy
from pathlib import Path

host = runpy.run_path(str(Path(__file__).with_name("word-host-smoke.py")))
with host["registration"](), host["own_word"]() as app:
    item = app.COMAddIns.Item("YCore.Word")
    item.Connect = True
    try:
        for pages in (10, 50, 100, 200):
            doc = app.Documents.Add()
            try:
                hwnd=doc.ActiveWindow.Hwnd
                if '--ui' in sys.argv:
                    output=host['ROOT']/'tmp/wordbuild/test-data'/f'timings-{hwnd}.json'
                    previous=output.stat().st_mtime_ns if output.exists() else 0
                    item.Object.MeasureInPanel(hwnd,pages)
                    for _ in range(900):
                        time.sleep(.1)
                        if output.exists() and output.stat().st_size and output.stat().st_mtime_ns>previous:
                            break
                    else: raise RuntimeError("Missing panel timing")
                    result=json.loads(output.read_text(encoding='utf8'))
                else:
                    result = json.loads(item.Object.Measure(hwnd, pages))
                print(result, flush=True)
                assert result["paragraphs"] == 30 * pages
            finally:
                if not doc.Path and doc.Content.Text.startswith("Benchmark paragraph 0."):
                    doc.Close(0)
    finally:
        item.Connect = False
