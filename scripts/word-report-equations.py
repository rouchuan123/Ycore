"""Native Word report regression. Only a temporary duplicate is writable."""
import hashlib, json, os, re, runpy, shutil, subprocess, sys, tempfile, time, zipfile
from pathlib import Path
from lxml import etree as ET
import win32gui

host=runpy.run_path(str(Path(__file__).with_name('word-host-smoke.py')))
root=host['ROOT']
exe=root/'tmp/wordbuild/WordFontHarness.exe'
subprocess.run([os.environ['WINDIR']+r'\Microsoft.NET\Framework64\v4.0.30319\csc.exe','/nologo','/platform:x64','/codepage:65001','/r:System.Web.Extensions.dll','/out:'+str(exe),str(root/'scripts/WordFontHarness.cs')],check=True)
W='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
M='{http://schemas.openxmlformats.org/officeDocument/2006/math}'
def prop(n,p,field,default=''):
    val=n.find(M+p+'Pr/'+M+field)
    return default if val is None else val.get(M+'val',default)
def render(n):
    # Independent projection of the saved Word structures, retaining argument boundaries.
    tag=ET.QName(n).localname
    def part(k):return render(n.find(M+k))
    if tag=='r':
        s=''.join(t.text or '' for t in n.findall(M+'t')).replace('−','-')
        style=prop(n,'r','scr')
        if style=='script':s=s.replace('L','ℒ')
        if style=='double-struck':s=s.replace('R','ℝ')
        return s
    if tag in ('sSub','sSup','sSubSup'):
        return part('e')+('_('+part('sub')+')' if tag!='sSup' else '')+('^('+part('sup')+')' if tag!='sSub' else '')
    if tag=='acc':
        assert prop(n,'acc','chr','\u0302')=='\u0302'
        return 'hat('+part('e')+')'
    if tag=='bar':
        assert prop(n,'bar','pos','top')=='top'
        return 'overline('+part('e')+')'
    if tag=='f':return '('+part('num')+')/('+part('den')+')'
    if tag=='rad':return '√('+part('e')+')'
    if tag=='d':return prop(n,'d','begChr','(')+part('e')+prop(n,'d','endChr',')')
    if tag=='m':
        assert all(len(row.findall(M+'e'))==1 for row in n.findall(M+'mr'))
        return ';'.join(render(row.find(M+'e')) for row in n.findall(M+'mr'))
    if tag=='nary':
        assert prop(n,'nary','chr','∑')=='∑'
        return '∑_('+part('sub')+')'+('^('+part('sup')+')' if part('sup') else '')+part('e')
    if tag.endswith('Pr') or not n.tag.startswith(M):return ''
    return ''.join(render(c) for c in n)

def signature(n):
    if n is None:return ()
    # Word can split runs and insert proofing language metadata on save.
    children=tuple(v for v in (signature(c) for c in n if c.tag!=W+'lang') if v)
    attrs=tuple(sorted((k,v) for k,v in n.attrib.items() if 'rsid' not in k))
    return (n.tag,attrs,children) if children or attrs or n.tag not in (W+'pPr',W+'rPr') else ()
def runs(p):
    return [(t.text or '',signature(r.find(W+'rPr'))) for r in p.iter(W+'r') for t in r.findall(W+'t')]
def read(path):
    with zipfile.ZipFile(path) as z:return ET.fromstring(z.read('word/document.xml'))
def compare(before,after):
    old=list(before.iter(W+'p'))
    new=list(after.iter(W+'p'))
    assert len(new)==len(old)==177
    assert len(list(after.iter(M+'oMath')))==10
    count=0
    issues=[]
    for i,(a,b) in enumerate(zip(old,new)):
        if signature(a.find(W+'pPr'))!=signature(b.find(W+'pPr')):issues.append(('paragraph format',i,signature(a.find(W+'pPr')),signature(b.find(W+'pPr'))))
        orig=runs(a)
        math=b.find('.//'+M+'oMath')
        if math is not None:
            count+=1
            raw=''.join(s for s,_ in orig)
            label=re.search(r'\s+\(2-'+str(count)+r'\)$',raw)
            assert label and len(list(b.iter(M+'oMath')))==1
            expr=raw[:label.start()].replace('−','-')
            normal=re.sub(r'([_^])([^\s(])',r'\1(\2)',expr)
            actual=render(math)
            assert actual==normal,('math',count,'length',len(actual),len(normal),'first difference',next((j for j,(x,y) in enumerate(zip(actual,normal)) if x!=y),None))
            required=[{'m':1,'mr':3},{'m':2,'mr':5},{'f':1,'rad':1},{'nary':1,'bar':1,'f':1},{'acc':2,'m':0},{'acc':2},{'nary':1,'acc':2,'f':1},{'sSub':7},{'f':2,'nary':1,'sSubSup':3},{'sSub':2}][count-1]
            for key,num in required.items():
                assert len(list(math.iter(M+key)))==num,('structure',count,key)
            if count in (4,7,9):
                body=render(math.find('.//'+M+'nary/'+M+'e'))
                assert body.endswith({4:'u_(i,t)',7:'^(2)',9:'])'}[count])
            orig=[(label.group(),orig[-1][1])]
            print('Verified saved equation',count,flush=True)
        def chars(items):return [(ch,style) for text,style in items for ch in text]
        if chars(orig)!=chars(runs(b)):issues.append(('ordinary text or font',i,[v for s,v in orig][:1],[v for s,v in runs(b)][:1]))
    assert count==10
    assert not issues,(len(issues),str(issues[0]).replace(W,'')[:450])
    print('All 177 paragraph formats, ordinary text, font properties and equation labels match',flush=True)

def verify_agent(before,after):
    old=list(before.iter(W+'p'))
    new=list(after.iter(W+'p'))
    assert len(old)==len(new)==177
    def normalize(expr):
        return re.sub(r'([_^])([^\s(])',r'\1(\2)',expr.replace('−','-').replace('∗','*'))
    headings=numbered=inline=0
    for i,(a,b) in enumerate(zip(old,new)):
        raw=''.join(t.text or '' for t in a.iter(W+'t'))
        # Preserve document order when projecting OMML back into the surrounding text.
        out=''
        for node in b.iter():
            if node.tag==M+'oMath':out+=render(node)
            elif node.tag==W+'t':out+=node.text or ''
        maths=list(b.iter(M+'oMath'))
        if re.search(r'\s+\(2-\d+\)$',raw):
            numbered+=1
            assert len(maths)==1 and ''.join(t.text or '' for t in b.iter(W+'t'))==re.search(r'\s+\(2-\d+\)$',raw).group(),i
            if numbered in (4,7,9):
                body=render(maths[0].find('.//'+M+'nary/'+M+'e'))
                assert body.endswith({4:'u_(i,t)',7:'^(2)',9:'])'}[numbered])
        else:inline+=len(maths)
        if raw!=out and re.fullmatch(r'\d+(?:\.\d+){0,2}  \S.*',out) and raw.replace(' ','')==out.replace(' ',''):
            headings+=1
            continue
        if normalize(raw)!=out.replace('−','-').replace('∗','*') and raw!=out:
            raise AssertionError(('text or formula mismatch',i,len(normalize(raw)),len(out)))
    print('Numbered',numbered,'inline',inline,'heading gaps',headings,flush=True)
    assert numbered==10 and inline>=35 and headings==13
    print('All 177 paragraphs match after projecting math and heading spacing',flush=True)

source=Path(sys.argv[1]).resolve(strict=True)
digest=lambda:hashlib.sha256(source.read_bytes()).digest()
initial=digest()
with tempfile.TemporaryDirectory(dir=root/'tmp') as tmp,host['own_word']() as app:
    copy=shutil.copyfile(source,Path(tmp)/'copy.docx')
    app.AutomationSecurity=3
    doc=app.Documents.Open(str(copy),AddToRecentFiles=False,ReadOnly=False,ConfirmConversions=False)
    child=None
    try:
        handles=[]
        win32gui.EnumChildWindows(doc.ActiveWindow.Hwnd,lambda h,_:handles.append(h) if win32gui.GetClassName(h)=='_WwG' else None,None)
        assert len(handles)==1 and (doc.OMaths.Count==0 or "--audit-result" in sys.argv)
        child=subprocess.Popen([exe,str(handles[0]),root/'apps/word-addin/dist/YCore.dll'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf8')
        def op(name,**args):
            child.stdin.write(json.dumps(dict(op=name,args=args))+'\n')
            child.stdin.flush()
            return json.loads(child.stdout.readline())
        if '--audit-result' in sys.argv:
            assert doc.OMaths.Count==45
            rules=dict(page=dict(width=210,height=297,top=30,bottom=25,left=25,right=25,gutter=10,header=16,footer=15),
                allText=dict(color='#000000'),running=dict(chapter=True,rule=True,pageNumber=True,restart=True),
                body=dict(east='宋体',latin='Times New Roman',size=12,line='exact',linePt=20,indentChars=2,before=0,after=0),
                heading1=dict(builtin=True,east='黑体',size=16,align='center',line='single',before=24,after=18,pageBreak=True),
                heading2=dict(builtin=True,east='黑体',size=15,align='left'),heading3=dict(builtin=True,east='黑体',size=14,align='left'))
            checked=op('audit',**rules)
            print('Result audit',checked.get('differences'),checked.get('matched'),checked.get('error'),flush=True)
            assert not any(checked['differences'].values())
            assert checked['matched']['equation']==10
            assert not op('textEquations',scope='all')['items']
            print('No duplicates',flush=True)
            sys.exit(0)
        if '--formatted' in sys.argv:
            rules=dict(heading1={'builtin':True},heading2={'builtin':True},heading3={'builtin':True},running={'header':'Test','chapter':True,'rule':True,'pageNumber':True,'restart':True},allText={'color':'#000000'},body={'east':'宋体','latin':'Times New Roman','size':12,'line':'exact','linePt':20,'indentChars':2})
            plan=op('audit',**rules)
            assert op('format',plan=plan['plan'],track=False)['textUnchanged']
        copy=Path(tmp)/'baseline.docx'
        doc.SaveAs2(str(copy),FileFormat=12,AddToRecentFiles=False)
        before=read(copy)
        text=doc.Content.Text
        live='--live' in sys.argv
        if live:
            rules=source.with_name('格式要求.md')
            seen=[]
            with subprocess.Popen(['node','scripts/word-report-agent.mjs','--live'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding='utf8') as agent:
                def send(data):
                    agent.stdin.write(json.dumps(data)+'\n')
                    agent.stdin.flush()
                send(dict(selection=op('capture'),attachment=dict(name=rules.name,text=rules.read_text('utf-8-sig'))))
                for line in agent.stdout:
                    req=json.loads(line)
                    name=req['op']
                    assert name not in ('deliver','undo','compose','edit','comment')
                    seen.append(name)
                    print(name,flush=True)
                    result=op(name,**req['args'])
                    if 'error' in result:print('Native error',result['error'][:100],flush=True)
                    if name=='textEquations':print('Candidates',len(result.get('items',[])),result.get('skipped'),flush=True)
                    if name=='convertTextEquations':print('Converted',result.get('converted'),result.get('reason'),'auto-height',result.get('minimumLineHeight'),flush=True)
                    if name=='format':print('Verified format',result.get('remaining'),flush=True)
                    send(result)
                assert agent.wait(timeout=15)==0
            print('Native equations:',doc.OMaths.Count,flush=True)
            assert 'format' in seen and 'convertTextEquations' in seen
        else:
            scan=op('textEquations')
            assert len(scan['items'])==10
            doc.Repaginate()
            time.sleep(3)
            assert doc.Content.Text==text
            result=op('convertTextEquations',ticket=scan['ticket'],indices=list(range(10)))
            print(result,flush=True)
            assert result.get('verified') and result['converted']==doc.OMaths.Count==10
            assert not op('textEquations')['items']
            doc.Undo(1)
            assert doc.OMaths.Count==0 and doc.Content.Text==text
            doc.Redo(1)
            assert doc.OMaths.Count==10
        doc.Save()
        child.stdin.close()
        child.wait(timeout=10)
        doc.Close(0)
        doc=None
        doc=app.Documents.Open(str(copy),AddToRecentFiles=False,ReadOnly=True,ConfirmConversions=False)
        assert doc.Paragraphs.Count==177
        if live:
            print('Saved count',doc.OMaths.Count,'pages',doc.ComputeStatistics(2),flush=True)
            assert doc.OMaths.Count>=10

        else:
            assert doc.OMaths.Count==10
            compare(before,read(copy))
        if '--preview' in sys.argv:
            dest=Path(sys.argv[sys.argv.index('--preview')+1]).resolve()
            dest.mkdir(parents=True,exist_ok=False)
            doc.ExportAsFixedFormat(str(dest/'preview.pdf'),17,OpenAfterExport=False)
            shutil.copyfile(copy,dest/'开题报告_公式转换副本.docx')
        if live:verify_agent(before,read(copy))
        print('Reopen OK',flush=True)
    finally:
        if child and child.poll() is None:
            child.stdin.close()
            child.wait(timeout=10)
        if doc is not None:doc.Close(0)
        assert digest()==initial
