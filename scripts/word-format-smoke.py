"""Validate only a temporary copy, no model access or save of the original."""
import hashlib, runpy, shutil, tempfile, subprocess, sys
from pathlib import Path
import win32gui
host=runpy.run_path(str(Path(__file__).with_name('word-host-smoke.py')))
root=host['ROOT']
source=Path(sys.argv[1]).resolve(strict=True)
digest=lambda f:hashlib.sha256(f.read_bytes()).digest()
initial=digest(source)
with host['registration'](),tempfile.TemporaryDirectory(dir=root/'tmp') as tmp,host['own_word']() as app:
    copy=shutil.copyfile(source,Path(tmp)/'copy.docx')
    item=app.COMAddIns.Item('YCore.Word')
    item.Connect=True
    app.AutomationSecurity=3
    doc=app.Documents.Open(str(copy),AddToRecentFiles=False,ReadOnly=False,ConfirmConversions=False)
    try:
        hwnd=doc.ActiveWindow.Hwnd
        before=doc.Content.Text
        report=item.Object.CheckCopy(str(copy),hwnd)
        print(report,flush=True)
        assert report.endswith("PASS")
        assert before==doc.Content.Text
        header=doc.Sections(1).Headers(1).Range
        assert header.Text.startswith("测试论文")
        assert header.Fields.Count==1 and "STYLEREF" in header.Fields(1).Code.Text
        assert doc.Paragraphs(1).OutlineLevel==1 and doc.Paragraphs(2).OutlineLevel==2
        assert doc.Paragraphs(1).Range.Text.strip() in header.Text
        assert doc.Sections(1).Footers(1).Range.Fields.Count==1
        assert (Path(str(copy)+".pdf")).read_bytes().startswith(b"%PDF")
        assert (Path(str(copy)+".copy.docx")).exists()
        assert doc.Paragraphs(1).Range.Font.Size==16
        assert doc.Paragraphs(2).Range.Font.Size==15
        assert doc.Paragraphs(3).Range.Font.Size==12
        assert abs(doc.PageSetup.TopMargin*25.4/72-30)<0.1
        print('Independent Word readback OK')
    finally:
        item.Connect=False
        doc.Close(0)
        assert digest(source)==initial
