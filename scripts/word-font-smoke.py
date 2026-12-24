"""Read back font properties in a private WINWORD process. Never replace the installed add-in."""
import base64, os, json, subprocess, runpy, tempfile, hashlib, shutil, sys, win32gui
from pathlib import Path
host=runpy.run_path(str(Path(__file__).with_name('word-host-smoke.py')))
root=host['ROOT']
exe=root/'tmp/wordbuild/WordFontHarness.exe'
subprocess.run([os.environ['WINDIR']+r'\Microsoft.NET\Framework64\v4.0.30319\csc.exe','/nologo','/platform:x64','/codepage:65001','/r:System.Web.Extensions.dll','/out:'+str(exe),str(root/'scripts/WordFontHarness.cs')],check=True)
with tempfile.TemporaryDirectory(dir=root/'tmp') as tmp,host['own_word']() as app:
    doc=app.ActiveDocument
    app.AutomationSecurity=3
    live='--live' in sys.argv
    equations='--equations' in sys.argv
    sample=len(sys.argv)>1 and not live and not equations
    if sample:
        source=Path(sys.argv[1]).resolve(strict=True)
        digest=lambda:hashlib.sha256(source.read_bytes()).digest()
        before=digest()
        copy=shutil.copyfile(source,Path(tmp)/'copy.docx')
        doc=app.Documents.Open(str(copy),AddToRecentFiles=False,ReadOnly=False,ConfirmConversions=False)
    handles=[]
    win32gui.EnumChildWindows(doc.ActiveWindow.Hwnd,lambda hwnd,_:handles.append(hwnd) if win32gui.GetClassName(hwnd)=='_WwG' else None,None)
    assert len(handles)==1
    child=subprocess.Popen([exe,str(handles[0]),root/'apps/word-addin/dist/YCore.dll'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf8')
    def op(name,**args):
        child.stdin.write(json.dumps(dict(op=name,args=args))+'\n')
        child.stdin.flush()
        return json.loads(child.stdout.readline())
    def check(rules,track=False):
        audit=op('audit',**rules)
        assert 'plan' in audit,audit.get('error')
        result=op('format',plan=audit['plan'],track=track)
        if sample and result.get('remaining',{}).get('allText'):
            from collections import Counter
            print('Colors',doc.Content.Font.Color,Counter(p.Range.Font.Color for p in doc.Paragraphs))
            for p in doc.Paragraphs:
                if p.Range.Font.Color!=0:
                    print('First mismatch',p.Range.Start,p.Range.End,p.Range.Font.Color,p.Range.Fields.Count,p.Range.OMaths.Count,p.Range.InlineShapes.Count,Counter(c.Font.Color for c in p.Range.Characters))
                    break
        assert result.get('textUnchanged') and not any(result['remaining'].values()),result
        return result
    try:
        if equations:
            formulas=['x_t=y^2','z=(x+y)/2','S=√(x^2+y^2)','a=hat(b)','u=overline(v)','x_i=Σ_(k=1)^n k','s=α+β','m=[x;y]','L=⟨x,y⟩','n=3']
            text='1 Heading\r'+'\r'.join(f+'  (2-'+str(i+1)+')' for i,f in enumerate(formulas))+'\rSee equation (2-2)'
            doc.Content.Text=text
            scan=op('textEquations')
            assert len(scan['items'])==10,scan
            doc.Range(0,1).Text='2'
            assert op('convertTextEquations',ticket=scan['ticket'],indices=[0])['execution_status']=='not_applied'
            doc.Range(0,1).Text='1'
            scan=op('textEquations')
            result=op('convertTextEquations',ticket=scan['ticket'],indices=list(range(10)))
            print('Conversion',result,flush=True)
            assert result.get('converted')==10 and doc.OMaths.Count==10
            for i in range(10):
                label='  (2-'+str(i+1)+')'
                assert doc.Paragraphs(i+2).Range.Text.endswith(label+'\r')
                assert label not in doc.OMaths(i+1).Range.Text
            assert not op('textEquations')['items']
            doc.Undo(1)
            assert doc.OMaths.Count==0 and doc.Content.Text==text+'\r'
            scan=op('textEquations')
            assert op('convertTextEquations',ticket=scan['ticket'],indices=[1])['converted']==1
            assert doc.Paragraphs(2).Range.Text.startswith(formulas[0])
            doc.Undo(1)
            doc.Content.Text='1 Heading\r'+r'y=\frac{\hat{x}_i}{\sqrt{d_k}}  (3-1)'+'\r'+r'y=\unknown{x}  (3-2)'+'\r'+'a'*80
            scan=op('textEquations')
            assert len(scan['items'])==1 and scan['skipped']==1
            pos=doc.Content.Text.index('3-1')
            doc.Range(pos,pos+1).Text='4'
            assert op('convertTextEquations',ticket=scan['ticket'],indices=[0])['retryable'] and not doc.OMaths.Count
            scan=op('textEquations')
            doc.Range(doc.Content.End-2,doc.Content.End-1).Text='b'
            assert op('convertTextEquations',ticket=scan['ticket'],indices=[0])['converted']==1
            assert doc.Paragraphs(2).Range.Text.endswith('  (4-1)\r')
            doc.Content.Text='1 Heading\r设x_t与X_t为变量，p_t^∗。\ry=x^2\r'
            scan=op('textEquations',scope='all')
            assert len(scan['items'])==4,scan
            result=op('convertTextEquations',ticket=scan['ticket'],indices=list(range(4)))
            assert result.get('converted')==4,result
            assert doc.Paragraphs(2).Range.OMaths.Count==3 and not op('textEquations',scope='all')['items']
            doc.Undo(1)
            table=doc.Tables.Add(doc.Range(doc.Content.End-1,doc.Content.End-1),1,1)
            table.Cell(1,1).Range.Text='变量b_k'
            full=op('find',text='变量b_k',start=0)
            point=op('subrange',ref=full['ref'],text='b_k',occurrence=1,point='before')
            ref=op('subrange',ref=full['ref'],text='b_k',occurrence=1)
            assert point['start']==point['end']==ref['start'] and ref['text']=='b_k'
            scan=op('textEquations',targets=[{'ref':ref['ref']}])
            result=op('convertTextEquations',ticket=scan['ticket'],indices=[0])
            assert result.get('converted')==1 and table.Cell(1,1).Range.OMaths.Count==1,result
            print('Numbered equations, stale plan, subset and undo OK')
        elif live:
            doc.Content.Text='1 Heading\rExample text'
            doc.Content.Font.Color=0xff0000
            doc.Range(0,0).Select()
            with subprocess.Popen(['node','scripts/word-model-smoke.mjs','--live','--format','--word','--fonts'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf8') as model:
                model.stdin.write(json.dumps(op('capture'))+'\n')
                model.stdin.flush()
                for line in model.stdout:
                    if line.startswith('FORMAT '):
                        _,name,params=line.split(' ',2)
                        assert name in ('read','outline','audit','format','extract','objects')
                        model.stdin.write(json.dumps(op(name,**json.loads(params)))+'\n')
                        model.stdin.flush()
                    else:print(line.strip(),flush=True)
                assert model.wait(timeout=10)==0
            r=doc.Paragraphs(2).Range
            assert doc.Content.Font.Color==0
            assert (r.Font.Italic,r.Font.Underline,r.Font.StrikeThrough,r.Font.Superscript,r.HighlightColorIndex)==(-1,3,-1,-1,7)
            assert doc.Content.Text=='1 Heading\rExample text\r'
            print('Live six attribute readback and explicit unsupported item OK')
        elif sample:
            original=doc.Content.Text
            doc.Paragraphs(1).Range.Font.Color=0xff0000
            rules={k:dict(builtin=True) for k in ['heading1','heading2','heading3']}
            rules['allText']=dict(color='#000000')
            result=check(rules)
            assert doc.Content.Text==original
            assert all(doc.Paragraphs(i).Range.Font.Color==0 for i in range(1,doc.Paragraphs.Count+1))
            doc.Undo(1)
            assert doc.Paragraphs(1).Range.Font.Color==0xff0000
            print('Black after heading styles, paragraphs and undo OK',doc.Paragraphs.Count,result['remaining'],flush=True)
        else:
            doc.Content.Text="1 Heading\rExample text\r[1] Example source"
            doc.Content.Font.Color=0xff0000
            doc.Range(11,13).Font.Color=255
            rules=dict(color='#123456',italic=True,underline='double',strike='single',script='super',highlight='yellow')
            check(dict(body=rules))
            r=doc.Paragraphs(2).Range
            assert (r.Font.Color,r.Font.Italic,r.Font.Underline,r.Font.StrikeThrough,r.Font.Superscript,r.HighlightColorIndex)==(0x563412,-1,3,-1,-1,7)
            assert doc.Paragraphs(1).Range.Font.Color==0xff0000
            sampled=op('extract')['rules']['body']
            assert all(sampled[k]==v for k,v in rules.items())
            fixture=Path(tmp)/'fixture.docx'
            doc.SaveAs2(str(fixture),FileFormat=12,AddToRecentFiles=False)
            imported=op('import',encoded=base64.b64encode(fixture.read_bytes()).decode())['rules']['body']
            assert all(imported.get(k)==v for k,v in rules.items()),imported
            print('Mixed colors, six attributes and template extraction OK',flush=True)
            check(dict(body=dict(color='#000000',italic=False,underline='wave',strike='double',script='sub',highlight='darkBlue')))
            assert r.Font.Color==0 and r.Font.Subscript==-1 and r.Font.DoubleStrikeThrough==-1 and r.HighlightColorIndex==9
            check(dict(allText=dict(color='#000000',italic=False,underline='none',strike='none',script='normal',highlight='none')))
            assert doc.Content.Font.Color==0 and r.Font.Subscript==0 and r.HighlightColorIndex==0 and r.Font.DoubleStrikeThrough==0
            assert op('audit',heading3=dict(italic=True))['unmatched']==['heading3']
            assert 'error' in op('audit',body=dict(color='#123'))
            doc.Range(11,14).Select()
            ref=op('capture')['ref']
            plan=op('auditSelection',ref=ref,font=dict(color='#FF0000',script='super'))
            doc.Range(16,17).Select()
            assert op('format',plan=plan['plan'],track=False)['remaining']=={'selection':0}
            assert doc.Range(11,14).Font.Color==255 and doc.Range(16,17).Font.Color==0
            doc.Undo(1)
            assert doc.Content.Font.Color==0
            print('Clear, super/sub, double strike, missing group, original selection and undo OK',flush=True)
            doc.TrackFormatting=True
            check(dict(body=dict(color='#008000',italic=True)),track=True)
            assert doc.Revisions.Count>0 and doc.TrackRevisions==False
            doc.Undo(1)
            assert doc.Paragraphs(2).Range.Font.Color==0
            print('Tracked format edit and undo OK',flush=True)
    finally:
        child.stdin.close()
        child.wait(timeout=10)
        if sample:
            doc.Close(0)
            assert digest()==before
        elif doc.Path and Path(doc.FullName)==Path(tmp)/'fixture.docx':doc.Close(0)
        elif not doc.Path and doc.Content.Text.startswith('1 Heading'):doc.Saved=True
