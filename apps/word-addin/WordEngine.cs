using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Security.Cryptography;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    // One engine belongs to one window, including when a document has two views.
    internal sealed partial class WordEngine {
        readonly Word.Window window;
        readonly Word.Document doc;
        readonly int hwnd;
        internal readonly string TemporaryKey;
        internal string FirstSavedKey { get; private set; }
        internal string Key {
            get {
                Check();
                if(String.IsNullOrEmpty(doc.Path))return TemporaryKey;
                var pathKey=Hash(doc.FullName);
                if(FirstSavedKey==null)FirstSavedKey=pathKey;
                return pathKey;
            }
        }
        sealed class Target {
            public Word.Range Range;
            public string Text;
            public string Surroundings;
            public string Parent;
        }
        Word.Range largeSelection;
        string largeFingerprint;
        readonly Dictionary<string,Target> targets=new Dictionary<string,Target>();
        public WordEngine(Word.Window w){
            window=w;doc=w.Document;hwnd=w.Hwnd;
            if(String.IsNullOrEmpty(doc.Path))TemporaryKey=Guid.NewGuid().ToString("N");
            else FirstSavedKey=Hash(doc.FullName);
        }
        static string Hash(string text){
            using(var h=SHA256.Create())return Convert.ToBase64String(h.ComputeHash(Encoding.UTF8.GetBytes(text)));
        }
        void Check(){
            if(window.Hwnd!=hwnd||window.Document!=doc)throw new InvalidOperationException("文档窗口已改变，请重新打开侧栏。");
        }
        string Surroundings(Word.Range r){
            return Hash(doc.Range(Math.Max(0,r.Start-32),Math.Min(doc.Content.End,r.End+32)).Text??"");
        }
        Map Snapshot(Word.Range r){
            return Snapshot(r,r.Start,r.End,doc.Content.End,false);
        }
        Map Snapshot(Word.Range r,int start,int end,int length,bool owned){
            if(r.StoryType!=Word.WdStoryType.wdMainTextStory)throw new InvalidOperationException("请选择正文范围。");
            if(end-start>30000)throw new InvalidOperationException("选区过长，请分段处理或使用章节读取。");
            if(targets.Count>=512)targets.Remove(targets.Keys.First());
            string id=Guid.NewGuid().ToString("N");
            string text=r.Text??"";
            string nearby=doc.Range(Math.Max(0,start-32),Math.Min(length,end+32)).Text??"";
            targets[id]=new Target{Range=owned?r:r.Duplicate,Text=text,Surroundings=Hash(nearby)};
            return new Map{{"ref",id},{"text",text},{"start",start},{"end",end}};
        }
        internal Map Capture(){
            Check();targets.Clear();largeSelection=null;largeFingerprint=null;
            var sel=window.Selection.Range;
            if(sel.Document!=doc)throw new InvalidOperationException("选区不属于当前文档");
            int start=sel.Start,end=sel.End,length=doc.Content.End;
            if(sel.StoryType!=Word.WdStoryType.wdMainTextStory)throw new InvalidOperationException("请选择正文范围。");
            if(end-start>30000){
                largeSelection=sel;
                largeFingerprint=Hash(start+"|"+end+"|"+sel.Text);
            }
            var result=end-start<=30000?Snapshot(sel,start,end,length,true):new Map{{"start",start},{"end",end},{"oversize",true}};
            var para=sel.Paragraphs.First.Range;
            int first=para.Start,last=para.End;
            if(last-first<=30000)result["paragraph"]=Snapshot(para,first,last,length,true);
            result["length"]=length;
            result["readOnly"]=doc.ReadOnly;
            result["protectedDocument"]=doc.ProtectionType!=Word.WdProtectionType.wdNoProtection;
            return result;
        }
        Target Resolve(string id){
            Target target;
            if(!targets.TryGetValue(id,out target)||target.Range.Document!=doc||
                (target.Range.Text??"")!=target.Text||Surroundings(target.Range)!=target.Surroundings)
                throw new InvalidOperationException("原文或相邻内容已变化，请重新读取并确认。");
            if(target.Parent!=null){
                var parent=Resolve(target.Parent);
                if(target.Range.Start<parent.Range.Start||target.Range.End>parent.Range.End)
                    throw new InvalidOperationException("段落超出了初始选区，请重新选择。");
            }
            return target;
        }
        object SelectionPage(Map args){
            var source=largeSelection;
            if(source==null||source.Document!=doc||largeFingerprint!=Hash(source.Start+"|"+source.End+"|"+source.Text))
                throw new InvalidOperationException("长选区已失效，请重新选择。");
            int from=Convert.ToInt32(args["start"]);
            if(from==-1)from=source.Start;
            if(from<source.Start||from>=source.End)throw new InvalidOperationException("选区起点越界");
            int limit=Math.Min(source.End,from+10000);
            var page=doc.Range(from,limit);
            if(limit<source.End){
                int boundary=page.Paragraphs.Last.Range.Start;
                if(boundary>from)limit=boundary;
                else if(Char.IsHighSurrogate((page.Text??"").LastOrDefault()))limit--;
            }
            page=doc.Range(from,limit);
            var result=Snapshot(page);
            result["selectionEnd"]=source.End;
            result["next"]=limit==source.End?-1:limit;
            return result;
        }
        object SplitParagraphs(Map args){
            var id=args.Str("ref");
            var source=Resolve(id);
            if(source.Parent!=null)throw new InvalidOperationException("已是单段范围");
            var selected=source.Range.Duplicate;
            int start=selected.Start,end=selected.End;
            if(args.ContainsKey("start")){
                int offset=Convert.ToInt32(args["start"]);
                if(offset<start||offset>=end)throw new InvalidOperationException("分段位置越界");
                selected.Start=start=offset;
            }
            var parts=new List<Map>();
            int skipped=0;
            foreach(Word.Paragraph paragraph in selected.Paragraphs){
                var r=paragraph.Range;
                var a=Math.Max(start,r.Start);
                var b=Math.Min(end,r.End);
                if(b<=a)continue;
                // Do not include Word's paragraph, section or cell delimiters.
                if(r.Tables.Count>0||r.Fields.Count>0||r.OMaths.Count>0||r.ContentControls.Count>0||
                   r.InlineShapes.Count>0||r.Hyperlinks.Count>0||r.Bookmarks.Count>0||r.Comments.Count>0||
                   r.Footnotes.Count>0||r.Endnotes.Count>0||r.Revisions.Count>0){skipped++;continue;}
                var part=doc.Range(a,b);
                var text=part.Text??"";
                if(text.EndsWith("\r")){part.End--;text=part.Text??"";}
                if(text.Length==0)continue;
                if(text.IndexOfAny(new[]{'\r','\a','\f'})>=0){skipped++;continue;}
                if(parts.Count==50)return new {parts,skipped,next=a};
                var snap=Snapshot(part);
                targets[snap.Str("ref")].Parent=id;
                parts.Add(snap);
            }
            return new {parts,skipped,next=-1};
        }
        // Range.Text can contain extra cell delimiters or omit field codes.
        // Never apply a projected string offset unless the native prefix agrees.
        int TextPosition(Target source,int offset){
            int start=source.Range.Start,end=source.Range.End;
            if(offset==0)return start;
            int low=start,high=end;
            int point=Math.Min(start+offset,end);
            while(low<=high){
                var prefix=doc.Range(start,point).Text??"";
                if(prefix.Length==offset){
                    if(source.Text.StartsWith(prefix,StringComparison.Ordinal))return point;
                    break;
                }
                if(prefix.Length<offset)low=point+1;
                else high=point-1;
                point=low+(high-low)/2;
            }
            throw new InvalidOperationException("原文与 Word 位置无法精确对应，请缩小读取范围。");
        }
        internal object Execute(string op,Map args){
            Check();
            if(args.ContainsKey("reviewFingerprint")&&args.Str("reviewFingerprint")!=Hash(doc.Content.End+"|"+doc.Content.Text))
                throw new InvalidOperationException("全文检查后文档已发生变化，请重新检查。");
            switch(op){
                case "subranges":{
                    var parts=new List<object>();
                    foreach(Map item in (System.Collections.IEnumerable)args["items"]){
                        if(parts.Count>=50)throw new InvalidOperationException("每次最多定位 50 处");
                        parts.Add(Execute("subrange",item));
                    }
                    return new {parts};
                }
                case "subrange":{
                    string parent=args.Str("ref"),text=args.Str("text");
                    var source=Resolve(parent);
                    int nth=Convert.ToInt32(args["occurrence"]);
                    if(text.Length==0||nth<1||nth>1000)
                        throw new InvalidOperationException("引用位置不精确，请用 word_find 直接定位。");
                    int offset=0;
                    for(int i=0;i<nth;i++){
                        int hit=source.Text.IndexOf(text,offset,StringComparison.Ordinal);
                        if(hit<0)throw new InvalidOperationException("指定原文在该范围内不存在。");
                        offset=hit+text.Length;
                    }
                    int begin=TextPosition(source,offset-text.Length);
                    if(begin+text.Length>source.Range.End)throw new InvalidOperationException("目标超出原文范围。");
                    var part=doc.Range(begin,begin+text.Length);
                    if(part.Text!=text)throw new InvalidOperationException("Word 位置与原文不符。");
                    if(args.Str("point")=="before")part.Collapse(Word.WdCollapseDirection.wdCollapseStart);
                    if(args.Str("point")=="after")part.Collapse(Word.WdCollapseDirection.wdCollapseEnd);
                    var result=Snapshot(part);
                    targets[result.Str("ref")].Parent=source.Parent??parent;
                    return result;
                }
                case "selectionPage":return SelectionPage(args);
                case "split":return SplitParagraphs(args);
                case "fingerprint":return new {fingerprint=Hash(doc.Content.End+"|"+doc.Content.Text)};
                case "structure":{
                    var rows=Scan();
                    return new {fingerprint=Hash(doc.Content.End+"|"+doc.Content.Text),
                        paragraphs=rows.Select(r=>new {r.start,r.end,r.kind}).ToArray()};
                }
                case "dois":return CollectDois();
                case "citations":return CheckCitations();
                case "inspectUndo":return InspectUndo();
                case "undo":return UndoOwnGroup(args.Str("token"));
                case "validateTemplate":{
                    ValidateRules(args);
                    ValidateRunning(args.Child("running"),Enabled(args.Child("heading1"),"builtin"));
                    return new {valid=true};
                }
                case "extract":return ExtractRules(args.Child("assignment"));
                case "deliver":return Deliver(args);
                case "objects":return ObjectList(args);
                case "textEquations":return FindTextEquations(args);
                case "convertTextEquations":return ConvertTextEquations(args);
                case "compose":return Compose(args);
                case "auditSelection":return AuditSelection(args);
                case "audit":return Audit(args);
                case "format":return ApplyFormat(args);
                case "headingGaps":return HeadingGaps(args);
                case "mentions":return Mentions(args);
                case "blocks":return Blocks(args);
                case "outline":return Outline(args);
                case "section":return Section(args);
                case "read":{
                    int start=Convert.ToInt32(args["start"]);
                    int count=Convert.ToInt32(args["count"]);
                    if(start<0||start>=doc.Content.End||count<1||count>20000)throw new InvalidOperationException("读取位置或长度超出范围");
                    int end=Math.Min(start+count,doc.Content.End);
                    var known=args.Str("knownRef");
                    if(!String.IsNullOrEmpty(known)){
                        Target cached;
                        if(targets.TryGetValue(known,out cached)&&cached.Range.Document==doc&&cached.Range.Start==start&&
                           cached.Range.End==end&&cached.Text==(cached.Range.Text??"")&&Surroundings(cached.Range)==cached.Surroundings)
                            return new {reused=true,@ref=known,start,end,length=doc.Content.End};
                    }
                    var r=Snapshot(doc.Range(start,end));
                    r["length"]=doc.Content.End;
                    return r;
                }
                case "find":{
                    var r=doc.Content;
                    var q=args.Str("text");
                    if(q.Length==0||q.Length>200)throw new InvalidOperationException("请指定短纯文本");
                    int from=Convert.ToInt32(args.Str("start")==""?"0":args.Str("start"));
                    if(from<0||from>=r.End)throw new InvalidOperationException("起点越界");
                    r.Start=from;
                    if(!r.Find.Execute(FindText:q.Replace("^","^^"),MatchCase:true,MatchWildcards:false,MatchWholeWord:false,Forward:true,Wrap:Word.WdFindWrap.wdFindStop,Format:false))return new {found=false};
                    return Snapshot(r);
                }
                case "edit":return Patch(new[]{args},(bool)args["track"]);
                case "patch":return Patch(((System.Collections.IEnumerable)args["changes"]).Cast<Map>().ToArray(),(bool)args["track"]);
                case "comment":return Comment(args);
                case "review":return Review(args);
                case "locate":return Locate(args);
                default:throw new InvalidOperationException("当前 Word 引擎不支持该操作");
            }
        }
        void Editable(){
            if(doc.ReadOnly)throw new InvalidOperationException("当前 Word 文档为只读。请另存为可编辑副本或取消文件只读属性后重新打开。");
            if(doc.ProtectionType!=Word.WdProtectionType.wdNoProtection)
                throw new InvalidOperationException("当前 Word 文档已启用编辑保护，请先确认编辑权限。");
        }
    }
}
