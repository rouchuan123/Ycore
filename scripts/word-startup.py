"""Measure real task pane startup with local test data, excluding remote inference."""
import os, runpy, subprocess
from pathlib import Path
import win32process
from word_fixture import fixture
host = runpy.run_path(str(Path(__file__).with_name("word-host-smoke.py")))
root = host["ROOT"]
with fixture(root,root/"tmp/wordbuild/test-data"),host["registration"](),host["own_word"]() as app:
    hwnd=app.ActiveWindow.Hwnd
    pid=win32process.GetWindowThreadProcessId(hwnd)[1]
    item=app.COMAddIns.Item("YCore.Word")
    item.Connect=True
    try:
        subprocess.run(["powershell.exe","-NoProfile","-File",str(root/"scripts/word-panel-check.ps1"),str(hwnd),"reopen"],check=True)
        lines=(Path(os.environ["TEMP"])/f"YCore-test-{pid}.log").read_text().splitlines()
        records=[]
        for line in lines:
            t,_,event=line.partition(' ')
            if t.isnumeric():
                if event=="startup":records.clear()
                records.append((event,int(t)))
        first=lambda name:next(t for label,t in records if label==name)
        last=lambda name:next(t for label,t in reversed(records) if label==name)
        print('Internal startup ms',first('startup done')-first('startup'))
        print('Cold pane navigation ms',first('Unknown')-first('Ribbon click'))
        print('Cold pane config ready ms',first('request success')-first('Ribbon click'))
        print('Hot pane reopen ms',last('reopened')-last('Ribbon click'))
    finally:
        item.Connect=False
