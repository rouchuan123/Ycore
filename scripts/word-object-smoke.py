import runpy, json, tempfile
from pathlib import Path
host=runpy.run_path(str(Path(__file__).with_name('word-host-smoke.py')))
with host['registration'](),host['own_word']() as app:
    item=app.COMAddIns.Item('YCore.Word')
    item.Connect=True
    doc=app.ActiveDocument
    with tempfile.TemporaryDirectory(dir=host['ROOT']/'tmp') as tmp:
        test=app.Documents.Add()
        try:
            identify=lambda bind:json.loads(item.Object.DocumentIdentity(bind))
            first=identify(True)
            assert first['key']==first['temporary'] and not first['initial']
            for folder in ('a','b'):
                target=Path(tmp)/folder/'same.docx'
                target.parent.mkdir()
                test.SaveAs2(str(target),FileFormat=12,AddToRecentFiles=False)
                if folder=='a':
                    saved=identify(False)
                    assert saved['initial']==saved['key']!=first['key']
                else:
                    renamed=identify(False)
                    assert renamed['initial']==saved['key']!=renamed['key']
            second=test.ActiveWindow.NewWindow()
            assert identify(True)['key']==renamed['key']
            second.Close()
            print('First save, same name Save As and second window identity OK',flush=True)
        finally:
            test.Close(0)
    doc.Activate()
    try:
        report=item.Object.Objects(app.ActiveWindow.Hwnd)
        print(report,flush=True)
        assert report.endswith('PASS')
    finally:
        item.Connect=False
        if not doc.Path and doc.Content.Text.startswith(('alpha and omega','A and Z')): doc.Saved=True
