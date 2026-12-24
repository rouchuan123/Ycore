"""Render narrow and wide task panes inside a disposable blank Word window."""
import json
import runpy
import time
import subprocess
from pathlib import Path
from word_fixture import fixture

host = runpy.run_path(str(Path(__file__).with_name("word-host-smoke.py")))
root = host["ROOT"]
data = root / "tmp/wordbuild/test-data"
with fixture(root, data), host["registration"](), host["own_word"]() as app:
    item = app.COMAddIns.Item("YCore.Word")
    item.Connect = True
    try:
        app.ActiveWindow.WindowState = 1
        subprocess.run(["powershell.exe","-NoProfile","-File",str(root/"scripts/word-panel-check.ps1"),str(app.ActiveWindow.Hwnd),"layout"],check=True)
        colors = set()
        for width, dark in ((320,False),(400,True),(800,False)):
            stem = "layout-" + str(width) + ("-dark" if dark else "-light")
            image = data / (stem + ".png")
            previous = image.stat().st_mtime_ns if image.exists() else 0
            item.Object.Layout(width, dark)
            for _ in range(130):
                time.sleep(.2)
                if image.exists() and image.stat().st_mtime_ns > previous and image.stat().st_size > 1000:
                    break
            else:
                raise RuntimeError(stem + " capture missing")
            report = json.loads((data / (stem + ".json")).read_text())
            print(stem,report,flush=True)
            assert report["layout"]
            colors.add(report["background"])
        assert len(colors) == 2
    finally:
        item.Connect = False
