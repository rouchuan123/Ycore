using System;
using System.IO;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Linq;
using System.Xml.Linq;
using Word=Microsoft.Office.Interop.Word;
namespace YCore {
using Map=Dictionary<string,object>;
static class EvalHost {
    delegate bool EnumProc(IntPtr h,IntPtr unused);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f,IntPtr p);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumProc f,IntPtr p);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll")] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
    [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h,uint id,ref Guid iid,[MarshalAs(UnmanagedType.IDispatch)] out object o);
    static Word.Application app;
    static Word.Document doc,blank;
    static WordEngine engine;
    static string target;
    static HashSet<string> requests=new HashSet<string>();
    static void Launch(){
        var exe=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),@"Microsoft Office\root\Office16\WINWORD.EXE");
        var p=Process.Start(new ProcessStartInfo(exe,"/w /a /q"){UseShellExecute=false,WindowStyle=ProcessWindowStyle.Hidden});
        Console.Error.WriteLine("WORD_PID="+p.Id);
        for(int i=0;i<100&&!p.HasExited&&app==null;i++){
            Thread.Sleep(200);
            EnumWindows((h,u)=>{
                int pid;
                GetWindowThreadProcessId(h,out pid);
                if(pid!=p.Id)return true;
                EnumChildWindows(h,(c,v)=>{
                    var name=new StringBuilder(64);GetClassName(c,name,64);
                    if(name.ToString()!="_WwG")return true;
                    object o;var iid=typeof(IDispatchMarker).GUID;
                    try{
                        if(AccessibleObjectFromWindow(c,0xfffffff0,ref iid,out o)==0){
                            var a=((Word.Window)o).Application;
                            int owner;GetWindowThreadProcessId(new IntPtr(a.ActiveWindow.Hwnd),out owner);
                            if(owner==p.Id&&a.Documents.Count==1&&a.ActiveDocument.Path==""){
                                blank=a.ActiveDocument;app=a;
                            }
                        }
                    }catch(COMException){}
                    return app==null;
                },IntPtr.Zero);
                return app==null;
            },IntPtr.Zero);
        }
        if(app==null)throw new Exception("无法定位专用 Microsoft Word 进程");
        app.Visible=false;app.DisplayAlerts=Word.WdAlertLevel.wdAlertsNone;
        app.AutomationSecurity=Microsoft.Office.Core.MsoAutomationSecurity.msoAutomationSecurityForceDisable;
    }
    [Guid("00020400-0000-0000-C000-000000000046")] interface IDispatchMarker{}
    static void Guard(){
        if(doc==null||doc.FullName!=target||app.ActiveDocument!=doc||app.Documents.Count!=1)
            throw new InvalidOperationException("评测窗口或副本发生变化，已停止操作"+app.Documents.Count+" "+(doc.FullName==target)+" "+(app.ActiveDocument==doc));
    }
    static object Dispatch(Map m){
        var op=m.Str("op");var a=m.Child("args");
        if(op=="open"){
            if(app==null)Launch();
            if(doc!=null||app.Documents.Count>0&&(app.Documents.Count!=1||app.ActiveDocument!=blank||!blank.Saved))throw new Exception("专用 Word 实例忙");
            target=Path.GetFullPath(a.Str("path"));
            var root=Path.GetFullPath("outputs/eval/runs")+Path.DirectorySeparatorChar;
            if(!target.StartsWith(root,StringComparison.OrdinalIgnoreCase)||Path.GetFileName(target)!="after.docx")throw new Exception("无效副本路径");
            app.Visible=(bool)a["visible"];
            doc=app.Documents.Open(target,ConfirmConversions:false,ReadOnly:false,AddToRecentFiles:false,Visible:true);
            doc.Activate();if(!(bool)a["visible"])app.Visible=false;
            Guard();if(doc.ReadOnly||doc.TrackRevisions||doc.Revisions.Count!=0)throw new Exception("副本只读或包含修订");
            doc.Repaginate();
            var window=doc.ActiveWindow;
            int pos=doc.Paragraphs[Convert.ToInt32(a["paragraph"])].Range.Start+Convert.ToInt32(a["offset"]);
            string selected=a.Str("text");
            window.Selection.SetRange(pos,pos+selected.Length);
            cachedXml=null;cachedSnapshot=null;
            engine=new WordEngine(window);requests.Clear();
            var selection=engine.Capture();
            if(selection.Str("text")!=selected)throw new Exception("初始选区不匹配");
            return new {selection,version=app.Build,snapshot=Snapshot(a.Str("fixture"))};
        }
        if(op=="close"){
            if(doc!=null&&doc.FullName==target)((Word._Document)doc).Close(false);
            doc=null;engine=null;return true;
        }
        Guard();
        if(op=="snapshot")return Snapshot(a.Str("fixture"));
        if(op=="capture"){
            if(a.ContainsKey("paragraph")){
                var pos=doc.Paragraphs[Convert.ToInt32(a["paragraph"])].Range.Start+Convert.ToInt32(a["offset"]);
                var text=a.Str("text");
                doc.ActiveWindow.Selection.SetRange(pos,pos+text.Length);
                if(engine.Capture().Str("text")!=text)throw new Exception("轮次选区不匹配");
            }else doc.ActiveWindow.Selection.SetRange(0,0);
            return engine.Capture();
        }
        if(op=="fixtureSamples"){
            var encoded=a.Str("base64");
            return Attachment.Extract("fixture.docx",encoded,"",a.Str("stylesOnly")=="True");
        }
        if(op=="finish"){
            doc.Save();if(a.Str("fixture")!="D14")doc.Repaginate();
            return Snapshot(a.Str("fixture"));
        }
        if(op=="deliver")throw new Exception("评测禁止另存和导出");
        if(new[]{"format","edit","patch","comment","compose","convertTextEquations","undo"}.Contains(op)){
            var id=a.Str("requestId");
            if(id.Length!=64||!requests.Add(id))throw new Exception("无效或重复写入");
        }
        return engine.Execute(op,a);
    }
    static void CheckGrids(){
        Launch();
        foreach(string kind in new[]{"plain","horizontal","vertical","nested","split"}){
            var sample=app.Documents.Add();
            try{
                var t=sample.Tables.Add(sample.Range(0,0),3,3);
                if(kind=="horizontal")t.Cell(1,1).Merge(t.Cell(1,2));
                if(kind=="vertical")t.Cell(1,1).Merge(t.Cell(2,1));
                if(kind=="nested"){
                    var r=t.Cell(2,2).Range;
                    r.Collapse(Word.WdCollapseDirection.wdCollapseStart);
                    sample.Tables.Add(r,2,2);
                }
                if(kind=="split")t.Cell(1,1).Split(1,2);
                bool simple=WordEngine.SimpleGrid(t);
                Console.WriteLine(kind+" simple="+simple);
                if(simple!=(kind=="plain"))throw new Exception("Grid guard failed: "+kind);
            }finally{((Word._Document)sample).Close(false);}
        }
    }
    [STAThread] public static void Main(string[] args){
        Console.InputEncoding=new UTF8Encoding(false);Console.OutputEncoding=new UTF8Encoding(false);
        try{
            if(args.Contains("--grid-test")){CheckGrids();return;}
            string line;
            while((line=Console.ReadLine())!=null){
                try{var result=Dispatch(Wire.Parse(line));Console.WriteLine(Wire.Json(new {result}));}
                catch(Exception e){Console.WriteLine(Wire.Json(new {error=e.Message}));}
            }
        }finally{
            if(app!=null){
                if(doc!=null&&doc.FullName==target)((Word._Document)doc).Close(false);
                if(app.Documents.Count==0||(app.Documents.Count==1&&app.ActiveDocument==blank&&blank.Saved))((Word._Application)app).Quit(false);
                else if(app.Documents.Count>0)app.Visible=true;
            }
        }
    }
    static object FontOf(Word.Range r){
        var f=r.Font;
        return new {east=f.NameFarEast,latin=f.NameAscii,size=f.Size,color=(int)f.Color,bold=f.Bold,italic=f.Italic,
            underline=(int)f.Underline,highlight=(int)r.HighlightColorIndex,sub=f.Subscript,sup=f.Superscript,
            strike=f.StrikeThrough,spacing=f.Spacing};
    }
    static IEnumerable<Word.Paragraph> MainParagraphs(bool skipTables){
        int at=0;
        if(skipTables){
            foreach(Word.Table table in doc.Tables){
                var bounds=table.Range;
                if(at<bounds.Start)foreach(Word.Paragraph p in doc.Range(at,bounds.Start).Paragraphs)yield return p;
                at=bounds.End;
            }
        }
        if(at<doc.Content.End)foreach(Word.Paragraph p in doc.Range(at,doc.Content.End).Paragraphs)yield return p;
    }
    // The long fixture has only main-story paragraphs. Reuse only byte-identical
    // Word XML (including formatting and styles) within the same open document.
    static string cachedXml;
    static object cachedSnapshot;
    static object Snapshot(string fixture){
        if(fixture!="D14")return CollectSnapshot(fixture);
        string xml=doc.Content.WordOpenXML;
        if(cachedSnapshot!=null&&xml==cachedXml)return cachedSnapshot;
        var current=CollectSnapshot(fixture);
        cachedXml=xml;cachedSnapshot=current;
        return current;
    }
    static object CollectSnapshot(string fixture){
        bool decision=fixture.StartsWith("D1");
        var annotations=new List<object>();
        var pictures=new List<object>();
        var grids=new List<object>();
        if(decision){
            foreach(Word.Comment c in doc.Comments)
                annotations.Add(new {text=c.Range.Text,anchor=c.Scope.Text,start=c.Scope.Start,end=c.Scope.End});
            if(doc.InlineShapes.Count>0){
                var xml=XDocument.Parse(doc.Content.WordOpenXML);
                XNamespace pkg="http://schemas.microsoft.com/office/2006/xmlPackage";
                XNamespace rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
                var parts=xml.Descendants(pkg+"part").ToDictionary(x=>(string)x.Attribute(pkg+"name"));
                var links=parts["/word/_rels/document.xml.rels"].Descendants().Where(x=>x.Name.LocalName=="Relationship")
                    .ToDictionary(x=>(string)x.Attribute("Id"),x=>(string)x.Attribute("Target"));
                int pos=1;
                foreach(var blip in parts["/word/document.xml"].Descendants().Where(x=>x.Name.LocalName=="blip")){
                    var pic=doc.InlineShapes[pos++];
                    var part=parts["/word/"+links[(string)blip.Attribute(rel+"embed")]].Element(pkg+"binaryData");
                    string digest;
                    using(var hash=System.Security.Cryptography.SHA256.Create())
                        digest=Convert.ToBase64String(hash.ComputeHash(Convert.FromBase64String(part.Value)));
                    pictures.Add(new {digest,start=pic.Range.Start,width=pic.Width,height=pic.Height});
                }
                if(pictures.Count!=doc.InlineShapes.Count)throw new Exception("图片内容核对不完整");
            }
            foreach(Word.Table table in doc.Tables){
                var cells=new List<string>();
                foreach(Word.Cell cell in table.Range.Cells)cells.Add(cell.Range.Text.TrimEnd('\r','\a'));
                grids.Add(cells);
            }
        }
        var paras=new List<object>();
        var tables=new List<object>();
        var fields=new List<object>();
        var math=new List<object>();
        var notes=new List<object>();
        var toc=new List<object>();
        var bookmarks=new List<object>();
        foreach(Word.TableOfContents t in doc.TablesOfContents)
            toc.Add(new {text=t.Range.Text,start=t.Range.Start,end=t.Range.End});
        foreach(Word.Bookmark b in doc.Bookmarks)bookmarks.Add(new {name=b.Name,start=b.Range.Start,end=b.Range.End,text=b.Range.Text});
        foreach(Word.Field f in doc.Fields)fields.Add(new {type=(int)f.Type,code=f.Code.Text.Trim(),text=f.Result.Text,start=f.Result.Start,end=f.Result.End});
        foreach(Word.Table t in doc.Tables){
            var border=new List<string>();
            foreach(int k in new[]{-1,-2,-3,-4,-5,-6}){
                var b=t.Borders[(Word.WdBorderType)k];
                border.Add((int)b.LineStyle+"/"+(int)b.LineWidth+"/"+(int)b.Color);
            }
            var h=t.Rows[1].Borders[Word.WdBorderType.wdBorderBottom];
            var f=t.Range.Font;
            bool noInnerLines=true;
            if(h.LineWidth==Word.WdLineWidth.wdLineWidth075pt){
                for(int row=2;row<t.Rows.Count;row++)
                    if(t.Rows[row].Borders[Word.WdBorderType.wdBorderBottom].LineStyle!=Word.WdLineStyle.wdLineStyleNone)noInnerLines=false;
            }
            tables.Add(new {start=t.Range.Start,rows=t.Rows.Count,cols=t.Columns.Count,text=t.Range.Text,border,noInnerLines,
                head=(int)h.LineStyle+"/"+(int)h.LineWidth+"/"+(int)h.Color,repeat=t.Rows[1].HeadingFormat,
                rest=t.Rows.Last.HeadingFormat,pages=(int)t.Range.Characters.Last.Information[Word.WdInformation.wdActiveEndPageNumber]-(int)t.Range.Characters.First.Information[Word.WdInformation.wdActiveEndPageNumber]+1,
                size=f.Size,east=f.NameFarEast,color=(int)f.Color});
        }
        foreach(Word.OMath m in doc.OMaths){
            var r=m.Range;
            var ns=XNamespace.Get("http://schemas.openxmlformats.org/officeDocument/2006/math");
            var xml=XDocument.Parse(r.WordOpenXML).Descendants(ns+"oMath").First();
            math.Add(new {start=r.Start,end=r.End,text=r.Text,shape=xml.Descendants().Where(e=>e.Name.Namespace==ns).Select(e=>e.Name.LocalName=="t"?e.Value:e.Name.LocalName).ToArray()});
        }
        if(fixture=="D03"){
            var section=doc.Sections[1];
            foreach(var r in new[]{section.Headers[Word.WdHeaderFooterIndex.wdHeaderFooterPrimary].Range,section.Footers[Word.WdHeaderFooterIndex.wdHeaderFooterPrimary].Range,doc.Footnotes[1].Range,doc.Endnotes[1].Range,doc.Shapes[1].TextFrame.TextRange})
                notes.Add(new {text=r.Text,font=FontOf(r)});
        }
        foreach(Word.Paragraph p in MainParagraphs(fixture=="D06"||decision)){
            var r=p.Range;
            if(fixture=="D03"&&r.Text=="\r\a")continue;
            var text=(r.Text??"").TrimEnd('\r','\a','\u0002');
            var runs=new List<object>();
            if(text.Length>0){

                int start=r.Start;
                int[] stops=new[]{text.Length};
                if(fixture=="D11")stops=Enumerable.Range(1,text.Length).ToArray();
                if(fixture=="D01"&&text.Contains("449 个缺陷")&&text.Contains("86 s")){
                    int i=text.IndexOf("449 个缺陷"),j=text.IndexOf("86 s");
                    stops=new[]{i,i+7,j,j+4,text.Length};
                }
                if(fixture=="D02"&&text.Length>10)stops=new[]{4,9,10,text.Length};
                if(fixture=="D03"&&text.Contains("退回")&&text.StartsWith("审查")){
                    int i=text.IndexOf("退回");stops=new[]{i,i+2,text.Length};
                }
                if(fixture!="D09"&&p.Range.Fields.Count==0)
                foreach(int stop in stops){
                    if(stop+r.Start>start)runs.Add(FontOf(doc.Range(start,r.Start+stop)));
                    start=r.Start+stop;
                }
            }
            int page=fixture=="D05"?(int)r.Information[Word.WdInformation.wdActiveEndAdjustedPageNumber]:0;
            paras.Add(new {text,start=r.Start,end=r.End,page,style=((Word.Style)p.get_Style()).NameLocal,level=(int)p.OutlineLevel,
                align=(int)p.Alignment,indent=p.CharacterUnitFirstLineIndent,line=(int)p.LineSpacingRule,pt=p.LineSpacing,
                before=p.SpaceBefore,after=p.SpaceAfter,runs});
        }
        var setup=doc.PageSetup;
        return new {annotations,pictures,grids,paras,tables,fields,bookmarks,toc,notes,math,geometry=new[]{setup.PageWidth,setup.PageHeight,setup.TopMargin,setup.BottomMargin,setup.LeftMargin,setup.RightMargin},
            revisions=doc.Revisions.Count,comments=doc.Comments.Count,images=doc.InlineShapes.Count,shapes=doc.Shapes.Count};
    }

}
}
