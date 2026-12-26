using System;
using System.Linq;
using System.Xml.Linq;
using System.Collections.Generic;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        class FormatPlan {
            public string Id,Stamp;
            public Word.Range Selection;
            public List<Row> Rows;
            public Map Rules,Assignment;
            public Dictionary<string,int> Differences;
        }
        FormatPlan plan;

        // Word regenerates package properties during pagination. Keep all Word
        // content and styles, excluding volatile proofing and rendering markers.
        string FormatStamp(){
            var xml=XDocument.Parse(doc.WordOpenXML,LoadOptions.PreserveWhitespace);
            XNamespace pkg="http://schemas.microsoft.com/office/2006/xmlPackage";
            XNamespace w="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
            var parts=xml.Descendants(pkg+"part").Where(x=>{
                var name=(string)x.Attribute(pkg+"name");
                return name!=null&&name.StartsWith("/word/")&&name!="/word/settings.xml";
            }).OrderBy(x=>(string)x.Attribute(pkg+"name")).ToList();
            if(!parts.Any(x=>(string)x.Attribute(pkg+"name")=="/word/document.xml"))throw new InvalidOperationException("无法校验文档快照");
            foreach(var part in parts){
                part.Descendants().Attributes().Where(a=>a.Name.LocalName.StartsWith("rsid")||a.Name.LocalName=="paraId"||a.Name.LocalName=="textId").Remove();
                part.Descendants(w+"proofErr").Remove();
                part.Descendants(w+"lastRenderedPageBreak").Remove();
                // Background proofing may split a run without changing the
                // characters or formatting. Keep field and object boundaries.
                foreach(var p in part.Descendants(w+"p")){
                    XElement previous=null;
                    foreach(var r in p.Elements().ToArray()){
                        if(r.Name!=w+"r"||r.HasAttributes||r.Element(w+"t")==null||
                           r.Elements().Any(x=>x.Name!=w+"t"&&x.Name!=w+"rPr")){
                            previous=null;continue;
                        }
                        var text=String.Concat(r.Elements(w+"t").Select(x=>x.Value));
                        if(previous!=null&&XNode.DeepEquals(previous.Element(w+"rPr"),r.Element(w+"rPr"))){
                            previous.Element(w+"t").Value+=text;
                            r.Remove();
                        }else{
                            r.Elements(w+"t").Remove();
                            r.Add(new XElement(w+"t",text));
                            previous=r;
                        }
                    }
                }
            }
            return Hash(String.Concat(parts.Select(x=>x.ToString(SaveOptions.DisableFormatting))));
        }
        static string Category(Row row){
            return row.level>0?"heading"+row.level:row.kind;
        }
        static bool Equal(object actual,object expected){
            if(expected is string)return String.Equals(Convert.ToString(actual),expected as string,StringComparison.OrdinalIgnoreCase);
            return Math.Abs(Convert.ToDouble(actual)-Convert.ToDouble(expected))<0.06;
        }
        static void ValidateRules(Map rules){
            if(rules.Count<1)throw new InvalidOperationException("请先提供格式要求");
            foreach(var pair in rules){
                var props=pair.Value as Map;
                if(pair.Key=="running")continue;
                bool page=pair.Key=="page";
                if(props==null||props.Count==0||(!page&&!new[]{"body","heading1","heading2","heading3","caption","reference","allText"}.Contains(pair.Key)))
                    throw new InvalidOperationException("格式范围无效");
                foreach(var kv in props){
                    string k=kv.Key;
                    if(page){
                        if(!new[]{"top","bottom","left","right","width","height","gutter","header","footer"}.Contains(k))
                            throw new InvalidOperationException("页面属性无效");
                        double mm=Convert.ToDouble(kv.Value);
                        if(mm<0||mm>((k=="height"||k=="width")?558:150)||((k=="height"||k=="width")&&mm<50))
                            throw new InvalidOperationException("页面尺寸超出范围");
                        continue;
                    }
                    if(ValidateFont(k,kv.Value)){
                        var all=rules.Child("allText");
                        if(pair.Key!="allText"&&all!=null&&all.ContainsKey(k)&&!Equal(all[k],kv.Value))throw new InvalidOperationException("全文与分组字体设置冲突，请分别指定范围。");
                        continue;
                    }
                    if(pair.Key=="allText")throw new InvalidOperationException("全文范围仅支持颜色、斜体、下划线、删除线、上下标和突出显示。");
                    switch(k){
                        case "east":case "latin":
                            if(!(kv.Value is string)||((string)kv.Value).Length<1||((string)kv.Value).Length>64)throw new InvalidOperationException("字体无效");
                            break;
                        case "align":
                            if(!new[]{"left","center","right","justify"}.Contains(kv.Value))throw new InvalidOperationException("对齐方式无效");
                            break;
                        case "builtin":
                            if(!pair.Key.StartsWith("heading")||!(kv.Value is bool))throw new InvalidOperationException("内置样式只适用于标题");
                            break;
                        case "bold":case "pageBreak":
                            if(!(kv.Value is bool))throw new InvalidOperationException("需要开关值");
                            break;
                        case "line":
                            if(!new[]{"single","1.5","double","exact"}.Contains(kv.Value)||((string)kv.Value=="exact"&&!props.ContainsKey("linePt")))throw new InvalidOperationException("行距设置无效");
                            break;
                        case "size":case "before":case "after":case "linePt":case "indentChars":case "spacing":
                            double n=Convert.ToDouble(kv.Value);
                            if(n<0||n>200||(k=="indentChars"&&n>20)||((k=="size"||k=="linePt")&&n<1)||k=="linePt"&&props.Str("line")!="exact")
                                throw new InvalidOperationException("段落或字号参数超出范围");
                            break;
                        default:throw new InvalidOperationException("未知格式属性");
                    }
                }
            }
        }
        // Word assigns a math typeface to inline OMath runs. Compare and apply
        // language fonts to prose only, while still checking paragraph properties.
        static int FormatProse(Word.Range range,Map rules,bool apply){
            if((!rules.ContainsKey("east")&&!rules.ContainsKey("latin"))||range.OMaths.Count==0)
                return FormatRange(range,rules,apply);
            var fonts=new Map();
            var rest=new Map(rules);
            foreach(string key in new[]{"east","latin"}){
                if(rest.ContainsKey(key)){fonts[key]=rest[key];rest.Remove(key);}
            }
            int diff=rest.Count==0?0:FormatRange(range,rest,apply);
            var part=range.Duplicate;
            int start=range.Start,end=range.End;
            foreach(Word.OMath formula in range.OMaths){
                var math=formula.Range;
                if(start<math.Start){
                    part.SetRange(start,Math.Min(end,math.Start));
                    diff+=FormatRange(part,fonts,apply);
                }
                start=Math.Max(start,math.End);
            }
            if(start<end){
                part.SetRange(start,end);
                diff+=FormatRange(part,fonts,apply);
            }
            return diff;
        }
        static int FormatRange(Word.Range r,Map props,bool apply){
            Word.Font f=r.Font;
            var p=r.ParagraphFormat;
            int diff=0;
            Action<object,object,Action> set=(actual,wanted,change)=>{
                if(!Equal(actual,wanted)){diff++;if(apply)change();}
            };
            foreach(var kv in props.OrderBy(k=>k.Key=="linePt"?1:0)){
                var val=kv.Value;
                switch(kv.Key){
                    default:CharacterFormat(r,f,kv.Key,val,set);break;
                    case "east":set(f.NameFarEast,val,()=>f.NameFarEast=(string)val);break;
                    case "latin":set(f.NameAscii,val,()=>f.NameAscii=(string)val);set(f.NameOther,val,()=>f.NameOther=(string)val);break;
                    case "size":set(f.Size,val,()=>f.Size=Convert.ToSingle(val));break;
                    case "spacing":set(f.Spacing,val,()=>f.Spacing=Convert.ToSingle(val));break;
                    case "bold":int bold=(bool)val?-1:0;set(f.Bold,bold,()=>f.Bold=bold);break;
                    case "before":set(p.SpaceBefore,val,()=>p.SpaceBefore=Convert.ToSingle(val));break;
                    case "after":set(p.SpaceAfter,val,()=>p.SpaceAfter=Convert.ToSingle(val));break;
                    case "indentChars":set(p.CharacterUnitFirstLineIndent,val,()=>p.CharacterUnitFirstLineIndent=Convert.ToSingle(val));break;
                    case "pageBreak":int page=(bool)val?-1:0;set(p.PageBreakBefore,page,()=>p.PageBreakBefore=page);break;
                    case "align":
                        int align=Array.IndexOf(new[]{"left","center","right","justify"},(string)val);
                        set((int)p.Alignment,align,()=>p.Alignment=(Word.WdParagraphAlignment)align);break;
                    case "line":
                        int line=Array.IndexOf(new[]{"single","1.5","double","","exact"},(string)val);
                        set((int)p.LineSpacingRule,line,()=>p.LineSpacingRule=(Word.WdLineSpacing)line);break;
                    case "linePt":set(p.LineSpacing,val,()=>p.LineSpacing=Convert.ToSingle(val));break;
                }
            }
            return diff;
        }
        static int Page(Word.PageSetup page,Map props,bool apply){
            int diff=0;
            foreach(var kv in props.OrderBy(x=>x.Key=="width"||x.Key=="height"?0:1)){
                float pt=Convert.ToSingle(kv.Value)*72/25.4f;
                Action<float,Action> set=(actual,change)=>{if(!Equal(actual,pt)){diff++;if(apply)change();}};
                switch(kv.Key){
                    case "top":set(page.TopMargin,()=>page.TopMargin=pt);break;
                    case "bottom":set(page.BottomMargin,()=>page.BottomMargin=pt);break;
                    case "left":set(page.LeftMargin,()=>page.LeftMargin=pt);break;
                    case "right":set(page.RightMargin,()=>page.RightMargin=pt);break;
                    case "width":set(page.PageWidth,()=>page.PageWidth=pt);break;
                    case "height":set(page.PageHeight,()=>page.PageHeight=pt);break;
                    case "gutter":set(page.Gutter,()=>page.Gutter=pt);break;
                    case "header":set(page.HeaderDistance,()=>page.HeaderDistance=pt);break;
                    case "footer":set(page.FooterDistance,()=>page.FooterDistance=pt);break;
                }
            }
            return diff;
        }
        object ExtractRules(Map assignment){
            var rows=Scan(assignment==null);
            if(assignment!=null)AssignRoles(rows,assignment);
            var samples=new Map();
            foreach(var group in rows.GroupBy(Category)){
                if(!new[]{"body","heading1","heading2","heading3","caption","reference"}.Contains(group.Key))continue;
                var row=group.OrderByDescending(x=>x.text.Length).First();
                var range=doc.Range(row.start,row.end);
                var f=range.Font;
                var p=range.ParagraphFormat;
                var style=new Map();
                SampleFont(range,style);
                if(!String.IsNullOrEmpty(f.NameFarEast))style["east"]=f.NameFarEast;
                if(!String.IsNullOrEmpty(f.NameAscii))style["latin"]=f.NameAscii;
                if(f.Size>=1&&f.Size<=200)style["size"]=f.Size;
                if(f.Bold==0||f.Bold==-1)style["bold"]=f.Bold==-1;
                if(p.SpaceBefore>=0&&p.SpaceBefore<=200)style["before"]=p.SpaceBefore;
                if(p.SpaceAfter>=0&&p.SpaceAfter<=200)style["after"]=p.SpaceAfter;
                if(p.CharacterUnitFirstLineIndent>=0&&p.CharacterUnitFirstLineIndent<=20)style["indentChars"]=p.CharacterUnitFirstLineIndent;
                int align=(int)p.Alignment;
                if(align>=0&&align<4)style["align"]=new[]{"left","center","right","justify"}[align];
                int line=(int)p.LineSpacingRule;
                if(line>=0&&line<=2)style["line"]=new[]{"single","1.5","double"}[line];
                if(line==4){style["line"]="exact";style["linePt"]=p.LineSpacing;}
                if(style.Count>0)samples[group.Key]=style;
            }
            var page=doc.Sections[1].PageSetup;
            Func<float,double> mm=x=>Math.Round(x*25.4/72,1);
            samples["page"]=new Map{{"width",mm(page.PageWidth)},{"height",mm(page.PageHeight)},{"left",mm(page.LeftMargin)},
                {"right",mm(page.RightMargin)},{"top",mm(page.TopMargin)},{"bottom",mm(page.BottomMargin)},{"gutter",mm(page.Gutter)},
                {"header",mm(page.HeaderDistance)},{"footer",mm(page.FooterDistance)}};
            return new {rules=samples,source=assignment!=null?"模型指定段落与首节":"每类最长段和首节抽样，需确认后复用"};
        }
        Dictionary<string,int> CheckFormat(FormatPlan fp,bool apply){
            var result=new Dictionary<string,int>();
            foreach(var index in FormatSteps(fp,apply,result)){}
            return result;
        }
        IEnumerable<int> FormatSteps(FormatPlan fp,bool apply,Dictionary<string,int> result){
            foreach(string key in fp.Rules.Keys)result[key]=0;
            if(fp.Selection!=null){
                result["selection"]=FormatRange(fp.Selection,fp.Rules.Child("selection"),apply)>0?1:0;
                yield break;
            }
            if(fp.Rules.ContainsKey("page")){
                foreach(Word.Section section in doc.Sections)
                    if(Page(section.PageSetup,fp.Rules.Child("page"),apply)>0)result["page"]++;
            }
            
            for(int i=0;i<fp.Rows.Count;i++){
                var row=fp.Rows[i];
                var key=Category(row);
                var rule=fp.Rules.Child(key);
                if(rule==null)continue;
                if(Enabled(rule,"builtin")){
                    var heading=doc.Range(row.start,row.end);
                    var builtIn=(Word.WdBuiltinStyle)((int)Word.WdBuiltinStyle.wdStyleHeading1-row.level+1);
                    var style=doc.Styles[builtIn];
                    bool different=((Word.Style)heading.Paragraphs.First.get_Style()).NameLocal!=style.NameLocal;
                    if(different){
                        if(heading.ListFormat.ListType!=Word.WdListType.wdListNoNumbering||style.ListTemplate!=null)
                            throw new InvalidOperationException("标题带有列表编号，需单独检查以免重复编号。");
                        if(apply)heading.Paragraphs.First.set_Style(style);
                    }
                    if(FormatRange(heading,rule,apply)>0||different)result[key]++;
                    yield return i+1;
                    continue;
                }
                int last=i;
                while(last+1<fp.Rows.Count&&Category(fp.Rows[last+1])==key&&fp.Rows[last].end==fp.Rows[last+1].start)last++;
                // Uniform or already matching runs can be handled with one COM range.
                var r=doc.Range(row.start,fp.Rows[last].end);
                if(apply||last==i||FormatProse(r,rule,false)==0){
                    if((apply||last==i)&&FormatProse(r,rule,apply)>0)result[key]+=last-i+1;
                }else{
                    for(int j=i;j<=last;j++){
                        if(FormatProse(doc.Range(fp.Rows[j].start,fp.Rows[j].end),rule,false)>0)result[key]++;
                        yield return j+1;
                    }
                }
                i=last;
                yield return i+1;
            }
            if(fp.Rules.ContainsKey("allText")){
                // Word can report wdUndefined on a long, uniformly formatted story.
                // Verify bounded groups and fall back to the individual paragraph ranges.
                var font=fp.Rules.Child("allText");
                if(apply)FormatRange(doc.Content,font,true);
                else for(int first=0;first<fp.Rows.Count;){
                    int last=first;
                    while(last+1<fp.Rows.Count&&last-first<31&&fp.Rows[last].end==fp.Rows[last+1].start)last++;
                    if(FormatRange(doc.Range(fp.Rows[first].start,fp.Rows[last].end),font,false)>0){
                        for(int j=first;j<=last;j++){
                            var row=fp.Rows[j];
                            if(FormatRange(doc.Range(row.start,row.end),font,false)>0)result["allText"]++;
                            yield return j+1;
                        }
                    }
                    first=last+1;
                    yield return first;
                }
            }
            if(fp.Rules.ContainsKey("running"))result["running"]=Running(fp.Rules.Child("running"),apply);
        }
        FormatPlan PrepareAudit(Map rules){
            plan=null;
            var assignment=rules.Child("assignment");
            if(assignment!=null){
                rules=new Map(rules);
                rules.Remove("assignment");
            }
            ValidateRules(rules);
            ValidateRunning(rules.Child("running"),Enabled(rules.Child("heading1"),"builtin"));
            if(rules.ContainsKey("running"))Running(rules.Child("running"),false);
            var fp=new FormatPlan{Id=Guid.NewGuid().ToString("N"),Rules=rules,Rows=Scan(assignment==null&&rules.Keys.Any(k=>!new[]{"allText","page","running"}.Contains(k))),Assignment=assignment};
            if(assignment!=null)AssignRoles(fp.Rows,assignment);
            if(Enabled(rules.Child("running"),"chapter")&&!fp.Rows.Any(r=>r.level==1))throw new InvalidOperationException("未识别到章标题");
            return fp;
        }
        object AuditSelection(Map args){
            plan=null;
            var rule=args.Child("font");
            ValidateRules(new Map{{"allText",rule}});
            var range=Resolve(args.Str("ref")).Range.Duplicate;
            if(range.Start>=range.End)throw new InvalidOperationException("请先选择要调整的文字。");
            var fp=new FormatPlan{Id=Guid.NewGuid().ToString("N"),Stamp=FormatStamp(),Rules=new Map{{"selection",rule}},Rows=new List<Row>(),Selection=range};
            return FinishAudit(fp,CheckFormat(fp,false));
        }
        object Audit(Map rules){
            var fp=PrepareAudit(rules);
            var diff=CheckFormat(fp,false);
            fp.Stamp=FormatStamp();
            return FinishAudit(fp,diff);
        }
        // Called on the Word UI thread. Yield between read-only slices only.
        // A single write must never expose an open UndoRecord to manual edits.
        internal IEnumerable<int> AuditSlices(Map rules,Action<object> complete){
            Check();
            var fp=PrepareAudit(rules);
            fp.Stamp=FormatStamp();
            var diff=new Dictionary<string,int>();
            var timer=System.Diagnostics.Stopwatch.StartNew();
            foreach(int index in FormatSteps(fp,false,diff)){
                if(timer.ElapsedMilliseconds<70)continue;
                yield return Math.Min(99,index*100/Math.Max(1,fp.Rows.Count));
                Check();
                timer.Restart();
            }
            if(fp.Stamp!=FormatStamp())throw new InvalidOperationException("检查期间文档发生变化，请重新检查。");
            complete(FinishAudit(fp,diff));
        }
        object FinishAudit(FormatPlan fp,Dictionary<string,int> diff){
            fp.Differences=diff;
            plan=fp;
            var matched=fp.Rows.GroupBy(Category).ToDictionary(g=>g.Key,g=>g.Count());
            var unmatched=fp.Rules.Keys.Where(k=>!new[]{"page","running","selection","allText"}.Contains(k)&&!matched.ContainsKey(k)).ToArray();
            return new {plan=fp.Id,canTrack=doc.TrackFormatting,differences=diff,matched,unmatched,
                candidates=fp.Rows.Where(r=>r.kind=="candidate").Take(60).Select(r=>new {r.level,r.text}).ToArray()};
        }
        object ApplyFormat(Map args){
            Editable();
            var fp=plan;
            plan=null;
            if(fp==null||fp.Id!=args.Str("plan")||fp.Stamp!=FormatStamp())throw new InvalidOperationException("文档已变化或计划失效，请重新检查格式。");
            bool track=(bool)args["track"],originalTrack=doc.TrackRevisions;
            if(track&&(!doc.TrackFormatting||fp.Rules.ContainsKey("page")||fp.Rules.ContainsKey("running")))throw new InvalidOperationException("页面设置或当前格式跟踪不支持可拒绝的修订。请先创建副本。");
            var undo=doc.Application.UndoRecord;
            if(undo.IsRecordingCustomRecord)throw new InvalidOperationException("当前无法独立撤销");
            var before=Hash(doc.Content.Text);
            var redraw=doc.Application.ScreenUpdating;
            BeginGroup(undo,"排版");
            try{
                doc.Application.ScreenUpdating=false;
                if(track&&!originalTrack)doc.TrackRevisions=true;
                var changed=fp.Differences;
                CheckFormat(fp,true);
                var remaining=CheckFormat(fp,false);
                targets.Clear();
                return new {changed,remaining,textUnchanged=Hash(doc.Content.Text)==before,pages=doc.ComputeStatistics(Word.WdStatistic.wdStatisticPages)};
            } finally {
                try{if(doc.TrackRevisions!=originalTrack)doc.TrackRevisions=originalTrack;}
                finally{
                    try{undo.EndCustomRecord();}
                    finally{doc.Application.ScreenUpdating=redraw;}
                }
            }
        }
    }
}
