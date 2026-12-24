"""Explicit live model test, restricted to an isolated synthetic document."""
import runpy
import subprocess
import sys
from pathlib import Path

if "--live" not in sys.argv:
    raise SystemExit("Pass --live to use the configured model")
formatting = "--format" in sys.argv
host = runpy.run_path(str(Path(__file__).with_name("word-host-smoke.py")))
with host["registration"](), host["own_word"]() as app:
    item = app.COMAddIns.Item("YCore.Word")
    item.Connect = True
    doc = app.ActiveDocument
    try:
        doc.Content.Text = "alpha and omega"
        doc.Range(0, 5).Select()
        hwnd = doc.ActiveWindow.Hwnd
        probe = item.Object
        selection = probe.LiveSelection(hwnd)
        with subprocess.Popen(["node", "scripts/word-model-smoke.mjs", "--live", "--word"] + (["--format"] if formatting else []),
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf8") as model:
            model.stdin.write(selection + "\n")
            model.stdin.flush()
            for line in model.stdout:
                if line.startswith("FORMAT ") and formatting:
                    _, op, args = line.split(" ", 2)
                    model.stdin.write(probe.LiveFormat(hwnd, op, args) + "\n")
                    model.stdin.flush()
                elif line.startswith("EDIT ") and not formatting:
                    model.stdin.write(probe.LiveEdit(hwnd, line[5:]) + "\n")
                    model.stdin.flush()
                else:
                    print(line.strip(), flush=True)
            assert model.wait(timeout=10) == 0
        if formatting:
            assert doc.Content.Text == "alpha and omega\r"
            assert abs(doc.PageSetup.PageWidth*25.4/72-210)<0.1
            assert abs(doc.PageSetup.PageHeight*25.4/72-297)<0.1
            assert abs(doc.PageSetup.TopMargin*25.4/72-30)<0.1
            assert doc.Content.Font.Size == 12
            assert doc.Content.Font.NameFarEast == "宋体"
            assert doc.Content.Font.NameAscii == "Times New Roman"
            assert doc.Content.ParagraphFormat.LineSpacingRule == 4
            assert doc.Content.ParagraphFormat.LineSpacing == 20
            assert doc.Content.ParagraphFormat.CharacterUnitFirstLineIndent == 2
            print("Attachment formatting readback OK")
        else:
            assert doc.Revisions.Count > 0 and "bravo" in doc.Content.Text
        doc.Undo(1)
        assert doc.Content.Text == "alpha and omega\r"
        print("Real Word readback and Undo OK")
    finally:
        item.Connect = False
        if doc.Content.Text.strip() in ("alpha and omega", "bravo and omega", "alphabravo and omega"):
            doc.Saved = True
