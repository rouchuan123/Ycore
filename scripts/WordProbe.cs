using System;
using System.Linq;
using Map=System.Collections.Generic.Dictionary<string,object>;
using System.Runtime.InteropServices;
using System.Diagnostics;
using Word=Microsoft.Office.Interop.Word;
using YCore;
namespace YCore {
public sealed partial class ThisAddIn {
    System.Windows.Forms.Control probeDispatcher;
    AssistantPanel testPanel;
    protected override object RequestComAddInAutomationService() {
        return Environment.GetEnvironmentVariable("YCORE_SMOKE")=="1"?new Probe(probeDispatcher,()=>word.ActiveWindow,(width,dark)=>{
            var win=word.ActiveWindow;
            if(win.Document.Path!=""||win.Document.Content.Text!="\r"||width<300||width>900)throw new Exception("Fresh blank fixture required");
            if(!windows.ContainsKey(win.Hwnd))Toggle(win);
            var pane=windows[win.Hwnd];
            pane.Width=width;
            testPanel.MeasureLayout(width,dark);
        }):null;
    }
}
internal sealed partial class AssistantPanel {
    internal async void StopOnProgress(){
        if(Environment.GetEnvironmentVariable("YCORE_AUDIT_STOP")!="1")return;
        try{
            await browser.ExecuteScriptAsync(@"(()=>{
                if(window.auditObserver)return;
                const watcher=new MutationObserver(()=>{
                    const indicator=document.querySelector('.wp-running');
                    const button=document.querySelector('button.wp-send');
                    if(!indicator?.textContent.includes('%')||!button||button.title!=='停止')return;
                    watcher.disconnect();
                    window.stoppedAt=performance.now();
                    button.click();
                });
                window.auditObserver=watcher;
                watcher.observe(document.body,{subtree:true,childList:true,characterData:true});
            })()");
        }catch(Exception ex){Trace.Mark(ex.GetType().Name);}
    }
    internal async void MeasureLayout(int width,bool dark){
        try{
            for(int i=0;i<80;i++){
                await System.Threading.Tasks.Task.Delay(200);
                if(browser.CoreWebView2==null)continue;
                if(await browser.ExecuteScriptAsync("!!document.querySelector('.wp .wp-send')")=="true")break;
            }
            var mode=dark?"dark":"light";
            await browser.ExecuteScriptAsync("document.documentElement.dataset.theme='"+mode+"'");
            await System.Threading.Tasks.Task.Delay(400);
            var report=await browser.ExecuteScriptAsync(@"(()=>{
                const pane=document.querySelector('.wp'), footer=pane.querySelector('footer'), button=pane.querySelector('.wp-send');
                const r=button.getBoundingClientRect();
                return {width:innerWidth, height:innerHeight, layout:pane.scrollWidth<=innerWidth+1 &&
                  footer.scrollWidth<=footer.clientWidth+1 && r.bottom<=innerHeight && r.right<=innerWidth && r.left>=0,
                  background:getComputedStyle(footer).backgroundColor};
            })()");
            var name="layout-"+width+"-"+mode;
            System.IO.File.WriteAllText(System.IO.Path.Combine(Environment.GetEnvironmentVariable("YCORE_TEST_DATA"),name+".json"),report);
            CaptureView(name);
        }catch(Exception e){Trace.Mark(e.Message);}
    }
}
[ComVisible(true),ClassInterface(ClassInterfaceType.AutoDual)]
public sealed class Probe : MarshalByRefObject {
    readonly Func<Word.Window> current;
    readonly Action<int,bool> layout;
    readonly System.Windows.Forms.Control dispatcher;
    internal Probe(System.Windows.Forms.Control ui,Func<Word.Window> active,Action<int,bool> measure){dispatcher=ui;current=active;layout=measure;}
    public void MeasureInPanel(int hwnd,int pages){
        dispatcher.BeginInvoke((Action)(()=>{
            var output=System.IO.Path.Combine(Environment.GetEnvironmentVariable("YCORE_TEST_DATA"),"timings-"+hwnd+".json");
            string result;
            try{result=Measure(hwnd,pages);}
            catch(Exception ex){result=Wire.Json(new {error=ex.Message});}
            System.IO.File.WriteAllText(output,result);
        }));
    }
    public void Layout(int width,bool dark){layout(width,dark);}
    WordEngine live;
    int liveWindow;
    WordEngine identity;
    public string DocumentIdentity(bool bind){
        if(bind)identity=new WordEngine(current());
        return Wire.Json(new {key=identity.Key,initial=identity.FirstSavedKey,temporary=identity.TemporaryKey});
    }
    public string LiveSelection(int hwnd){
        var win=current();
        if(win.Hwnd!=hwnd||win.Document.Path!=""||win.Document.Content.Text!="alpha and omega\r")throw new Exception("Synthetic fixture only");
        live=new WordEngine(win);
        liveWindow=hwnd;
        return Wire.Json(live.Capture());
    }
    public string LiveFormat(int hwnd,string operation,string json){
        if(live==null||liveWindow!=hwnd||current().Hwnd!=hwnd||current().Document.Path!=""||current().Document.Content.Text!="alpha and omega\r")
            throw new Exception("Synthetic fixture only");
        if(operation!="outline"&&operation!="audit"&&operation!="format"&&operation!="read"&&operation!="objects"&&operation!="extract")
            throw new Exception("Unexpected operation");
        return Wire.Json(live.Execute(operation,Wire.Parse(json)));
    }
    public string LiveEdit(int hwnd,string json){
        var args=Wire.Parse(json);
        if(live==null||liveWindow!=hwnd||current().Hwnd!=hwnd||args.Str("action")!="replace"||args.Str("original")!="alpha"||args.Str("text")!="bravo")
            throw new Exception("Unexpected edit");
        var engine=live;
        live=null;
        return Wire.Json(engine.Execute("edit",args));
    }
    public string Measure(int hwnd,int pages){
        var win=current();
        var doc=win.Document;
        if(win.Hwnd!=hwnd||doc.Path!=""||doc.Content.Text!="\r"||pages<1||pages>200)throw new Exception("Expected a fresh fixture");
        var engine=new WordEngine(win);
        var text=new System.Text.StringBuilder();
        for(int i=0;i<pages*30;i++)text.Append("Benchmark paragraph ").Append(i).Append(".\r");
        doc.Content.Text=text.ToString().TrimEnd('\r');
        var setup=doc.PageSetup;
        setup.PageHeight=750;setup.TopMargin=72;setup.BottomMargin=72;
        var fmt=doc.Content.ParagraphFormat;
        fmt.SpaceBefore=0;fmt.SpaceAfter=0;fmt.WidowControl=0;fmt.KeepTogether=0;fmt.KeepWithNext=0;
        fmt.DisableLineHeightGrid=-1;
        fmt.LineSpacingRule=Word.WdLineSpacing.wdLineSpaceExactly;fmt.LineSpacing=20;
        doc.Repaginate();
        var timer=Stopwatch.StartNew();
        var outline=Wire.Parse(Wire.Json(engine.Execute("outline",Wire.Parse("{}"))));
        var scan=timer.ElapsedMilliseconds;
        if(Convert.ToInt32(outline["paragraphs"])!=pages*30)throw new Exception("Unexpected paragraphs "+outline["paragraphs"]);
        doc.Range(0,9).Select();
        var times=new double[11];
        for(int i=0;i<times.Length;i++){
            timer.Restart();
            var selection=engine.Capture();
            times[i]=Math.Round(timer.Elapsed.TotalMilliseconds,3);
            if(selection.Str("text")!="Benchmark")throw new Exception("Unexpected selection");
        }
        Array.Sort(times);
        if(pages>=50){
            doc.Range(10,doc.Content.End-7).Select();
            var captured=engine.Capture();
            if(!captured.ContainsKey("oversize")||captured.ContainsKey("text"))throw new Exception("Unexpected full projection");
            doc.Range(0,0).Select();
            int next=-1;
            var all=new System.Text.StringBuilder();
            do{
                var part=Wire.Parse(Wire.Json(engine.Execute("selectionPage",Wire.Parse("{'start':"+next+"}"))));
                if(Convert.ToInt32(part["start"])!=(next==-1?10:next))throw new Exception("Page gap");
                all.Append(part.Str("text"));
                next=Convert.ToInt32(part["next"]);
            }while(next!=-1);
            if(all.ToString()!=doc.Range(10,doc.Content.End-7).Text)throw new Exception("Selection changed");
            doc.Range(15,16).Text="Z";
            bool refused=false;
            try{engine.Execute("selectionPage",Wire.Parse("{'start':-1}"));}
            catch(InvalidOperationException){refused=true;}
            if(!refused)throw new Exception("Stale selection");
            doc.Undo(1);

        }
        var edits=new double[7];
        for(int i=0;i<edits.Length;i++){
            doc.Range(0,9).Select();
            var selection=engine.Capture();
            var command=Wire.Parse("{'action':'replace','original':'Benchmark','text':'Alternate','track':false}");
            command["ref"]=selection["ref"];
            timer.Restart();
            var receipt=engine.Execute("edit",command);
            edits[i]=Math.Round(timer.Elapsed.TotalMilliseconds,3);
            if(!doc.Range(0,9).Text.Equals("Alternate"))throw new Exception("Unexpected edit");
            doc.Undo(1);
        }
        Array.Sort(edits);
        return Wire.Json(new {editMedianMs=edits[3],editMaxMs=edits[6],pages=outline["pages"],paragraphs=outline["paragraphs"],outlineMs=scan,selectionMedianMs=times[5],selectionMaxMs=times[10]});
    }
    public string Objects(int hwnd){
        var output=new System.Text.StringBuilder();
        try{
            var win=current();
            var doc=win.Document;
            if(win.Hwnd!=hwnd||doc.Path!=""||doc.Content.Text!="\r")throw new Exception("Expected a fresh fixture");
            var engine=new WordEngine(win);
            Func<string,string,System.Collections.Generic.Dictionary<string,object>> op=(name,json)=>Wire.Parse(Wire.Json(engine.Execute(name,Wire.Parse(json))));
            doc.Content.Text="alpha and omega\rsecond\r";
            doc.Range(0,5).Font.Bold=-1;
            doc.Range(10,15).Font.Italic=-1;
            doc.Range(0,15).Select();
            var styled=engine.Capture();
            var result=op("edit","{'ref':'"+styled["ref"]+"','action':'replace','original':'alpha and omega','text':'alpha versus omega','track':false}");
            if(!(bool)result["verified"]||!doc.Content.Text.StartsWith("alpha versus omega")||
                doc.Range(0,5).Font.Bold!=-1||doc.Range(13,18).Font.Italic!=-1)throw new Exception("Mixed format damaged");
            doc.Undo(1);
            if(!doc.Content.Text.StartsWith("alpha and omega"))throw new Exception("Mixed undo failed");
            doc.Range(0,15).Font.Reset();
            output.AppendLine("Mixed formatting + undo OK");
            doc.Content.Text="alpha and omega\rsecond\rthird tail";
            doc.Paragraphs[2].set_Style(Word.WdBuiltinStyle.wdStyleHeading2);
            doc.Range(6,28).Select();
            var multi=engine.Capture();
            var segments=op("split","{'ref':'"+multi["ref"]+"'}");
            var parts=new System.Collections.Generic.List<System.Collections.Generic.Dictionary<string,object>>();
            foreach(var entry in (System.Collections.IEnumerable)segments["parts"])parts.Add(Wire.Parse(Wire.Json(entry)));
            if(parts.Count!=3||parts[0].Str("text")!="and omega"||parts[2].Str("text")!="third")throw new Exception("Split bounds failed");
            doc.Range(0,0).Select();
            var revised=op("patch","{'track':true,'changes':[{'ref':'"+parts[0]["ref"]+"','action':'replace','original':'and omega','text':'first'},{'ref':'"+parts[2]["ref"]+"','action':'replace','original':'third','text':'last'}]}");
            if(!(bool)revised["verified"]||doc.Revisions.Count<2||doc.Paragraphs[2].OutlineLevel!=Word.WdOutlineLevel.wdOutlineLevel2||
               !doc.Content.Text.Contains("first")||!doc.Content.Text.Contains("last")||!doc.Content.Text.Contains("second"))throw new Exception("Partial paragraph patch failed");
            doc.Undo(1);
            if(doc.Content.Text!="alpha and omega\rsecond\rthird tail\r")throw new Exception("Multi undo failed");
            doc.Range(6,28).Select();
            multi=engine.Capture();
            segments=op("split","{'ref':'"+multi["ref"]+"'}");
            parts.Clear();
            foreach(var entry in (System.Collections.IEnumerable)segments["parts"])parts.Add(Wire.Parse(Wire.Json(entry)));
            doc.Range(16,22).Text="manual";
            bool conflict=false;
            try{op("edit","{'track':false,'ref':'"+parts[0]["ref"]+"','action':'replace','original':'and omega','text':'new'}");}
            catch(InvalidOperationException){conflict=true;}
            if(!conflict||!doc.Content.Text.Contains("manual"))throw new Exception("Multi conflict failed");
            doc.Content.Text="alpha and omega\rsecond\r";
            doc.Content.set_Style(Word.WdBuiltinStyle.wdStyleNormal);
            output.AppendLine("Bounded multi-paragraph edit, partial acceptance, heading, undo and conflict OK");
            var first=op("find","{'text':'alpha','start':0}");
            var second=op("find","{'text':'omega','start':0}");
            var patch=op("patch","{'track':false,'changes':[{'ref':'"+first["ref"]+"','action':'replace','original':'alpha','text':'A'},{'ref':'"+second["ref"]+"','action':'replace','original':'omega','text':'Z'}]}");
            if(!doc.Content.Text.StartsWith("A and Z")||!(bool)patch["verified"])throw new Exception("Batch edit failed");
            var lastEdit=op("inspectUndo","{}");
            var reverted=op("undo","{'token':'"+lastEdit["token"]+"'}");
            if(!(bool)reverted["verified"]||!doc.Content.Text.StartsWith("alpha and omega"))throw new Exception("Undo failed");
            output.AppendLine("Batch + undo OK");
            var ref1=op("find","{'text':'alpha','start':0}");
            var comment=op("comment","{'ref':'"+ref1["ref"]+"','original':'alpha','text':'Review'}");
            if(doc.Comments.Count!=1)throw new Exception("Comment failed");
            output.AppendLine("Comment OK");
            var pending=op("inspectUndo","{}");
            doc.Range(0,0).Text="manual";
            bool rejected=false;
            try{op("undo","{'token':'"+pending["token"]+"'}");}
            catch(InvalidOperationException){rejected=true;}
            if(!rejected||!doc.Content.Text.StartsWith("manualalpha"))throw new Exception("Manual change lost");
            doc.Undo(1);
            output.AppendLine("Manual edit protected OK");
            doc.Range(doc.Content.End-1,doc.Content.End-1).Select();
            var sel=engine.Capture();
            var eq=op("objects","{'kind':'equations','start':1}");
            var inserted=op("compose","{'action':'insertEquation','ref':'"+sel["ref"]+"','snapshot':'"+eq["snapshot"]+"','text':'x^2+y^2'}");
            if(doc.OMaths.Count!=1)throw new Exception("Equation failed");
            output.AppendLine("Equation OK");
            eq=op("objects","{'kind':'equations','start':1}");
            var replacement=Wire.Parse("{'action':'replaceEquation','index':1,'text':'a^2+b^2=c^2'}");
            replacement["original"]=doc.OMaths[1].Range.Text;
            replacement["snapshot"]=eq["snapshot"];
            var changedFormula=Wire.Parse(Wire.Json(engine.Execute("compose",replacement)));
            if(!(bool)changedFormula["verified"]||doc.OMaths[1].Functions.Count==0||!doc.OMaths[1].Range.Text.Normalize(System.Text.NormalizationForm.FormKC).Contains("c"))throw new Exception("Equation replace failed");
            output.AppendLine("Equation replacement OK");
            eq=op("objects","{'kind':'equations','start':1}");
            var caption=op("compose","{'action':'caption','index':1,'label':'公式','bookmark':'YCoreEquation1','snapshot':'"+eq["snapshot"]+"','text':'示例'}");
            if(!doc.Bookmarks.Exists("YCoreEquation1")||doc.Fields.Count!=1)throw new Exception("Caption failed");
            output.AppendLine("Caption OK");
            doc.Range(16,16).Select();
            sel=engine.Capture();
            var marks=op("objects","{'kind':'bookmarks','start':1}");
            var link=op("compose","{'action':'insertReference','ref':'"+sel["ref"]+"','bookmark':'YCoreEquation1','snapshot':'"+marks["snapshot"]+"'}");
            if(doc.Fields.Count!=2||!link.Str("value").Contains("1"))throw new Exception("REF failed");
            output.AppendLine("Cross-reference OK");
            var table=doc.Tables.Add(doc.Range(doc.Content.End-1,doc.Content.End-1),2,2);
            table.Cell(2,1).Range.Text="old";
            var cells=op("objects","{'kind':'cells','table':1,'start':1}");
            var changed=op("compose","{'action':'setCell','table':1,'index':3,'original':'old','text':'new','snapshot':'"+cells["snapshot"]+"'}");
            if(!(bool)changed["verified"]||table.Cell(2,1).Range.Text!="new\r\a")throw new Exception("Cell failed");
            doc.Undo(1);
            if(table.Cell(2,1).Range.Text!="old\r\a")throw new Exception("Cell undo failed");
            output.AppendLine("Cell + undo OK");
            table.Borders.Enable=1;
            var tables=op("objects","{'kind':'tables','start':1}");
            var styledTable=op("compose","{'action':'threeLineTable','index':1,'repeatHeader':true,'snapshot':'"+tables["snapshot"]+"'}");
            if(!(bool)styledTable["verified"]||table.Cell(2,1).Range.Text!="old\r\a"||table.Rows[1].HeadingFormat!=-1||
               table.Borders[Word.WdBorderType.wdBorderTop].LineWidth!=Word.WdLineWidth.wdLineWidth150pt)throw new Exception("Table style failed");
            tables=op("objects","{'kind':'tables','start':1}");
            var tableCaption=op("compose","{'action':'caption','label':'表','text':'数据','index':1,'bookmark':'YCoreTable1','snapshot':'"+tables["snapshot"]+"'}");
            if(!(bool)tableCaption["verified"]||!doc.Bookmarks.Exists("YCoreTable1")||doc.Bookmarks["YCoreTable1"].Range.End>=doc.Tables[1].Range.Start||
               table.Cell(1,1).Range.Text!="\r\a"||table.Cell(2,1).Range.Text!="old\r\a"||doc.Bookmarks["YCoreTable1"].Range.Fields.Count!=1)
                throw new Exception("Table caption failed");
            output.AppendLine("Three-line table, repeating header and table caption OK");
            doc.Content.Text="alpha and omega\r";
            var fixture=System.IO.Path.Combine(Environment.GetEnvironmentVariable("YCORE_TEST_DATA"),"object-fixture.png");
            using(var bitmap=new System.Drawing.Bitmap(240,120))bitmap.Save(fixture,System.Drawing.Imaging.ImageFormat.Png);
            var picture=doc.InlineShapes.AddPicture(fixture,false,true,doc.Range(doc.Content.End-1,doc.Content.End-1));
            var ratio=picture.Height/picture.Width;
            var images=op("objects","{'kind':'pictures','start':1}");
            op("compose","{'action':'resizePicture','index':1,'widthPt':90,'snapshot':'"+images["snapshot"]+"'}");
            if(Math.Abs(picture.Width-90)>.5||Math.Abs(picture.Height/picture.Width-ratio)>.02)throw new Exception("Picture ratio failed");
            images=op("objects","{'kind':'pictures','start':1}");
            op("compose","{'action':'caption','label':'图','index':1,'bookmark':'YCoreFig1','text':'示意图','snapshot':'"+images["snapshot"]+"'}");
            if(!doc.Bookmarks.Exists("YCoreFig1")||doc.Bookmarks["YCoreFig1"].Range.Start<=picture.Range.Start)throw new Exception("Picture caption failed");
            output.AppendLine("Image size, aspect ratio and figure caption OK");
            doc.Content.Text="alpha and omega [1–3, 5]\r参考文献\r[1] A (https://doi.org/10.1038/nature14539).\r[2] B\r[2] Duplicate\r[4] D";
            var audit=op("citations","{}");
            if(Wire.Json(audit["missing"])!="[3,5]"||Wire.Json(audit["unused"])!="[4]"||Wire.Json(audit["duplicate"])!="[2]")throw new Exception("Citation mismatch");
            var dois=Wire.Json(op("dois","{}"));
            if(!dois.Contains("10.1038/nature14539")||dois.Contains("Duplicate"))throw new Exception("Unexpected DOI projection");
            output.AppendLine("Citation audit and DOI extraction OK");
            doc.Content.Text="alpha and omega";
            for(int i=0;i<3;i++){
                doc.Range(doc.Content.End-1,doc.Content.End-1).InsertBreak(Word.WdBreakType.wdSectionBreakNextPage);
                doc.Range(doc.Content.End-1,doc.Content.End-1).Text="part "+i;
            }
            if(doc.Sections.Count!=4)throw new Exception("Section count");
            var running=op("audit","{'running':{'firstSection':2,'bodySection':3,'header':'Test','pageNumber':true,'restart':true}}");
            var applied=op("format","{'track':false,'plan':'"+running["plan"]+"'}");
            if(Convert.ToInt32(applied.Child("remaining")["running"])!=0)throw new Exception("Running format failed");
            var main=Word.WdHeaderFooterIndex.wdHeaderFooterPrimary;
            if(doc.Sections[1].Footers[main].Range.Fields.Count!=0||doc.Sections[1].Headers[main].Range.Text.Trim()!="")throw new Exception("Cover changed");
            if(doc.Sections[2].Footers[main].PageNumbers.NumberStyle!=Word.WdPageNumberStyle.wdPageNumberStyleUppercaseRoman||
               !doc.Sections[3].Footers[main].PageNumbers.RestartNumberingAtSection||
               doc.Sections[4].Footers[main].PageNumbers.RestartNumberingAtSection)throw new Exception("Page sequence");
            output.AppendLine("Cover + Roman + Arabic + continuation OK");
            op("undo","{'token':'"+op("inspectUndo","{}")["token"]+"'}");
            doc.PageSetup.OddAndEvenPagesHeaderFooter=-1;
            doc.PageSetup.DifferentFirstPageHeaderFooter=-1;
            running=op("audit","{'running':{'firstSection':2,'bodySection':3,'header':'Test','pageNumber':true,'restart':true}}");
            applied=op("format","{'track':false,'plan':'"+running["plan"]+"'}");
            foreach(var part in new[]{Word.WdHeaderFooterIndex.wdHeaderFooterFirstPage,Word.WdHeaderFooterIndex.wdHeaderFooterEvenPages,main}){
                if(doc.Sections[2].Footers[part].Range.Fields.Count!=1||doc.Sections[3].Headers[part].Range.Text.Trim()!="Test")
                    throw new Exception("Missing running part "+part);
            }
            output.AppendLine("First + odd/even header and footer OK");
            doc.Content.Text="alpha and omega\r\rChapter 1\rBody";
            doc.Paragraphs[3].set_Style(Word.WdBuiltinStyle.wdStyleHeading1);
            int at=doc.Paragraphs[2].Range.Start;
            doc.Range(at,at).Select();
            sel=engine.Capture();
            var toc=op("objects","{'kind':'contents','start':1}");
            op("compose","{'action':'insertContents','ref':'"+sel["ref"]+"','snapshot':'"+toc["snapshot"]+"'}");
            if(doc.TablesOfContents.Count!=1||!doc.TablesOfContents[1].Range.Text.Contains("Chapter 1"))throw new Exception("Missing entry");
            output.AppendLine("Native TOC OK");
            return output.ToString()+"PASS";
        }catch(Exception ex){return output.ToString()+ex.Message+" "+ex.StackTrace;}
    }
    public string CheckCopy(string path,int hwnd){
        var output=new System.Text.StringBuilder();
        try {
            var win=current();
            if(win.Document.FullName!=path||win.Hwnd!=hwnd)throw new Exception("Unexpected document");
        var engine=new WordEngine(win);
        var timer=Stopwatch.StartNew();
        var outline=Wire.Json(engine.Execute("outline",Wire.Parse("{}")));
        var summary=Wire.Parse(outline);
        output.AppendLine("Structure "+timer.ElapsedMilliseconds+" ms "+Wire.Json(summary["counts"]));
        var rules=Wire.Parse(@"{
          'running':{'header':'测试论文','chapter':true,'rule':true,'pageNumber':true,'restart':true},
          'page':{'width':210,'height':297,'top':30,'bottom':25,'left':25,'right':25,'gutter':10,'header':16,'footer':15},
          'body':{'east':'宋体','latin':'Times New Roman','size':12,'spacing':0,'line':'exact','linePt':20,'before':0,'after':0,'indentChars':2},
          'heading1':{'builtin':true,'east':'黑体','size':16,'align':'center','line':'single','before':24,'after':18,'pageBreak':true},
          'heading2':{'builtin':true,'east':'黑体','size':15,'align':'left'},
          'heading3':{'builtin':true,'east':'黑体','size':14,'align':'left'}
        }");
        timer.Restart();
        var audit=Wire.Parse(Wire.Json(engine.Execute("audit",rules)));
        output.AppendLine("Saved after audit: "+win.Document.Saved);
        output.AppendLine("Audit "+timer.ElapsedMilliseconds+" ms "+Wire.Json(audit["differences"]));
        timer.Restart();
        var command=Wire.Parse("{'track':false}");
        command["plan"]=audit["plan"];
        command["kind"]="formatCopy";
        command["destination"]=path+".copy.docx";
        var saved=Wire.Parse(Wire.Json(engine.Execute("deliver",command)));
        if(!(bool)saved["verified"])throw new Exception("Copy failed");
        output.AppendLine("Formatted copy OK");
        var encoded=Convert.ToBase64String(System.IO.File.ReadAllBytes(path+".copy.docx"));
        var attachment=Wire.Parse(Wire.Json(Attachment.Extract("template.docx",encoded,"只提取格式模板")));
        var imported=attachment.Child("rules");
        var samples=((System.Collections.IEnumerable)attachment["samples"]).Cast<Map>().Select(x=>x.Child("sample")).ToArray();
        if(attachment.ContainsKey("text")||samples.Any(x=>x["preview"]!=null)||
           !samples.Any(x=>x.Child("rule").Str("east")=="宋体")||
           !samples.Any(x=>x.Child("rule").ContainsKey("size")&&Convert.ToDouble(x.Child("rule")["size"])==16)||
           Math.Abs(Convert.ToDouble(imported.Child("page")["top"])-30)>0.1)throw new Exception("Template extraction failed");
        engine.Execute("audit",imported);
        output.AppendLine("DOCX template import without body text OK");
        command["kind"]="pdf";
        command["destination"]=path+".pdf";
        engine.Execute("deliver",command);
        output.AppendLine("PDF OK");
        audit=Wire.Parse(Wire.Json(engine.Execute("audit",rules)));
        command["plan"]=audit["plan"];
        timer.Restart();
        var result=Wire.Parse(Wire.Json(engine.Execute("format",command)));
        output.AppendLine("Apply+verify "+timer.ElapsedMilliseconds+" ms "+Wire.Json(result));
        if(!(bool)result["textUnchanged"])throw new Exception("Text changed");
        foreach(var diff in result.Child("remaining").Values)if(Convert.ToInt32(diff)!=0)throw new Exception("Format mismatch");
        var gaps=Wire.Parse(Wire.Json(engine.Execute("headingGaps",Wire.Parse("{'spaces':2}"))));
        var changes=new System.Collections.Generic.List<object>();
        foreach(var entry in (System.Collections.IEnumerable)gaps["changes"])
            changes.Add(Wire.Parse(Wire.Json(entry)).Child("change"));
        if(changes.Count==0)throw new Exception("No spacing proposals");
        var patch=Wire.Parse("{'track':false}");
        patch["changes"]=changes.ToArray();
        var written=Wire.Parse(Wire.Json(engine.Execute("patch",patch)));
        if(!(bool)written["verified"])throw new Exception("Spacing edit failed");
        var remaining=Wire.Parse(Wire.Json(engine.Execute("headingGaps",Wire.Parse("{'spaces':2}"))));
        if(Wire.Json(remaining["changes"])!="[]")throw new Exception("Spacing mismatch");
        engine.Execute("undo",Wire.Parse(Wire.Json(engine.Execute("inspectUndo",Wire.Parse("{}")))));
        output.AppendLine("Heading spacing + grouped restore OK: "+changes.Count);
            return output.ToString()+"PASS";
        } catch(Exception e){return output.ToString()+e.GetType().Name+" "+e.HResult+" "+e.Message;}
    }
}
}
