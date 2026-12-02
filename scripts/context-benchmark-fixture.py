"""Disposable Word fixture controller. Never opens an existing user document.

Run with the workspace virtualenv Python. Artifacts live in tmp/context-benchmark-fixture.
The benchmark sends atomic command.json requests; finish always closes only this instance.
"""
import hashlib
import json
import time
from pathlib import Path
import pythoncom
import win32com.client


def main():
    root=Path(__file__).resolve().parents[1]/'tmp'/'context-benchmark-fixture'
    root.mkdir(parents=True,exist_ok=True)
    pythoncom.CoInitialize()
    app=win32com.client.DispatchEx('Word.Application')
    try:
        app.Visible=True
        app.DisplayAlerts=0
        doc=app.Documents.Add()
        original=''
        def reset():
            nonlocal original
            doc.TrackRevisions=False
            if doc.Revisions.Count:doc.Revisions.AcceptAll()
            sections=[]
            for chapter in range(1,6):
                sections.append(f'第{chapter}章 光学测量\r')
                for i in range(22):
                    text=f'第{chapter}章第{i}段：实验采用光学测量，记录样品响应、测量条件及仪器参数。原始记录应保留单位和误差范围。'*5
                    if i==0:text+='本章定义响应时间为信号达到稳态值的时间。测量距离为10 mm。'
                    if chapter==5 and i==1:text+='本实验的同一测量距离记为10 cm，需核实与前文的关系。'
                    sections.append(text+'\r')
            doc.Content.Text=''.join(sections)
            doc.Content.Style=doc.Styles.Item(-1)
            doc.Content.Font.Size=12
            doc.Content.ParagraphFormat.LineSpacingRule=0
            for i in range(1,int(doc.Paragraphs.Count)+1):
                p=doc.Paragraphs.Item(i)
                if str(p.Range.Text).strip().endswith('章 光学测量'):p.Range.Style=doc.Styles.Item(-2)
            original=str(doc.Content.Text)
        reset()
        doc.SaveAs2(str(root/'context-benchmark.docx'))
        print(str(root/'context-benchmark.docx'),flush=True)
        deadline=time.monotonic()+4*3600
        while time.monotonic()<deadline:
            command=root/'command.json'
            if command.exists():
                try:c=json.loads(command.read_text(encoding='utf8'))
                except (OSError,json.JSONDecodeError):time.sleep(.1);continue
                command.unlink()
                if c['action']=='finish':break
                if c['action']=='reset':reset()
                if c['action']=='external_edit':
                    doc.TrackRevisions=False
                    doc.Paragraphs.Item(2).Range.InsertBefore('人工修正：测量仪器已经校准。')
                paragraphs=list(doc.Content.Paragraphs)
                state={'request':c['request'],'characters':len(str(doc.Content.Text)),'text_unchanged':str(doc.Content.Text)==original,
                       'text_hash':hashlib.sha256(str(doc.Content.Text).encode()).hexdigest(),'revisions':int(doc.Revisions.Count),
                       'paragraphs':len(paragraphs),'double_count':sum(int(p.Format.LineSpacingRule)==2 for p in paragraphs),
                       'body_count':sum(int(p.OutlineLevel)==10 and bool(str(p.Range.Text).strip()) for p in paragraphs),
                       'headings':[{'size':float(p.Range.Font.Size),'font':str(p.Range.Font.NameFarEast),'line':int(p.Format.LineSpacingRule)} for p in paragraphs if int(p.OutlineLevel)<10]}
                temporary=root/'state.tmp';temporary.write_text(json.dumps(state,ensure_ascii=False),encoding='utf8');temporary.replace(root/'state.json')
            pythoncom.PumpWaitingMessages();time.sleep(.1)
    finally:
        app.Quit(0)
        pythoncom.CoUninitialize()


if __name__=='__main__':main()
