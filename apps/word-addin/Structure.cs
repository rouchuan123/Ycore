using System;
using System.Text.RegularExpressions;
using System.Linq;
using System.Collections.Generic;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        class Row {
            public int start,end,level;
            public string kind,text;
        }
        static readonly Regex Numbered=new Regex(@"^(?<number>\d{1,2}(?:[.．]\d{1,2}){0,5})(?:[\s、]+|(?=[\u4e00-\u9fff]))(?<title>.+)$");
        static readonly Regex Chapter=new Regex(@"^第[零一二三四五六七八九十百0-9]+[章节篇]");
        static readonly Regex Caption=new Regex(@"^[图表]\s*\d+(?:[-.－]\d+)*\s+\S");
        List<Row> Scan(){
            var rows=new List<Row>();
            bool tables=doc.Tables.Count>0;
            // Fast path for ordinary body-only documents. Word positions must
            // exactly agree with the text projection, otherwise use real ranges.
            var body=doc.Content;
            var raw=body.Text??"";
            if(!tables&&body.Start==0&&raw.Length==body.End&&raw.EndsWith("\r")
               &&raw.IndexOfAny(new[]{'\a','\f','\v'})<0&&doc.Revisions.Count==0
               &&doc.Fields.Count==0&&doc.OMaths.Count==0&&doc.ContentControls.Count==0
               &&body.ParagraphFormat.OutlineLevel==Word.WdOutlineLevel.wdOutlineLevelBodyText){
                int pos=0;
                foreach(string line in raw.Substring(0,raw.Length-1).Split('\r')){
                    int end=pos+line.Length+1;
                    rows.Add(Classify(pos,end,line.Trim(),false,0));
                    pos=end;
                }
                if(rows.Count==doc.Paragraphs.Count)return rows;
                rows.Clear();
            }
            bool hasMath=doc.OMaths.Count>0;
            foreach(Word.Paragraph par in doc.Paragraphs){
                var r=par.Range;
                string text=(r.Text??"").Trim();
                bool table=tables&&(bool)r.Information[Word.WdInformation.wdWithInTable];
                int level=(int)par.OutlineLevel;
                if(level>9)level=0;
                var row=Classify(r.Start,r.End,text,table,level);
                // A display formula is not running prose. Exclude it from body line-height rules.
                if(hasMath&&row.kind=="body"&&r.OMaths.Count==1){
                    var math=r.OMaths[1].Range;
                    var suffix=doc.Range(math.End,r.End).Text??"";
                    if(String.IsNullOrWhiteSpace(doc.Range(r.Start,math.Start).Text)&&
                       (String.IsNullOrWhiteSpace(suffix)||EquationLabel.IsMatch(suffix)))row.kind="equation";
                }
                rows.Add(row);
            }
            return rows;
        }
        static Row Classify(int start,int end,string text,bool table,int level){
                string kind="body";
                if(table||text.Contains("｜"))kind="table";
                else if(text.Length==0)kind="blank";
                else if(Caption.IsMatch(text))kind="caption";
                else if(text.StartsWith("[")&&Regex.IsMatch(text,@"^\[\d+\]"))kind="reference";
                else if(level>0)kind="heading";
                else if(text.Length<85&&!Regex.IsMatch(text,@"[。；！？，]$")){
                    var match=Numbered.Match(text);
                    if(match.Success){
                        level=match.Groups["number"].Value.Split('.','．').Length;
                        kind="candidate";
                    }else if(Chapter.IsMatch(text)||Regex.IsMatch(text,@"^(摘要|参考文献|致谢|附录|Abstract)$")){
                        level=text.StartsWith("第")&&text.Contains("节")?2:1;
                        kind="candidate";
                    }
                }
                if(kind!="heading"&&kind!="candidate")level=0;
            return new Row{start=start,end=end,level=level,kind=kind,text=text};
        }
        internal static string TemplateCategory(string text){
            var row=Classify(0,text.Length,text.Trim(),false,0);
            return row.level<=3?Category(row):"skip";
        }
        object HeadingGaps(Map args){
            int spaces=Convert.ToInt32(args["spaces"]);
            if(spaces<1||spaces>4)throw new InvalidOperationException("仅支持一到四个空格");
            var changes=new List<object>();
            int skipped=0;
            foreach(var row in Scan().Where(r=>r.level>0)){
                if(changes.Count>=50)break;
                var match=Numbered.Match(row.text);
                if(!match.Success){skipped++;continue;}
                int a=match.Groups["number"].Length,b=match.Groups["title"].Index;
                string gap=row.text.Substring(a,b-a);
                var desired=new string(' ',spaces);
                if(gap==desired)continue;
                var r=doc.Range(row.start,row.end);
                if(gap.Trim().Length!=0||r.Text.TrimEnd('\r')!=row.text||r.ListFormat.ListType!=Word.WdListType.wdListNoNumbering){
                    skipped++;continue;
                }
                var target=doc.Range(row.start+a,row.start+b);
                if((target.Text??"")!=gap){skipped++;continue;}
                var original=Snapshot(target);
                changes.Add(new {before=row.text,after=row.text.Substring(0,a)+desired+row.text.Substring(b),
                    change=new {action="replace",original=gap,text=desired,@ref=original["ref"]}});
            }
            return new {changes,skipped,limit=50};
        }
        object Mentions(Map args){
            Check();
            var from=Math.Max(0,Convert.ToInt32(args["start"]));
            var rows=Scan().Where(r=>r.start>=from&&(r.level>0||r.kind=="caption")).Take(51).ToArray();
            return new {items=rows.Take(50).Select(r=>new {label=r.text.Substring(0,Math.Min(100,r.text.Length)),start=r.start,kind=r.kind=="caption"?"题注":"章节"}).ToArray(),
                next=rows.Length>50?rows[50].start:-1};
        }
        object Outline(Map args){
            var rows=Scan();
            int from=args.ContainsKey("start")?Convert.ToInt32(args["start"]):0;
            var titles=rows.Where(r=>r.level>0&&r.start>=from).Take(101).ToList();
            return new {paragraphs=rows.Count,length=doc.Content.End,pages=doc.ComputeStatistics(Word.WdStatistic.wdStatisticPages),
                headings=titles.Take(100).Select(r=>new {r.start,r.end,r.level,r.kind,title=r.text.Substring(0,Math.Min(150,r.text.Length))}).ToArray(),
                next=titles.Count>100?titles[100].start:-1,counts=rows.GroupBy(r=>r.kind).ToDictionary(g=>g.Key,g=>g.Count())};
        }
        object Section(Map args){
            var rows=Scan();
            int anchor=Convert.ToInt32(args["position"]);
            var heading=rows.LastOrDefault(r=>r.level>0&&r.start<=anchor);
            if(heading==null)throw new InvalidOperationException("未找到上级标题，请明确章节范围。");
            var following=rows.FirstOrDefault(r=>r.start>heading.start&&r.level>0&&r.level<=heading.level);
            int end=following==null?doc.Content.End:following.start;
            int start=Math.Max(heading.start,Convert.ToInt32(args["start"]));
            if(start>=end)throw new InvalidOperationException("已超出章节范围");
            var data=Snapshot(doc.Range(start,Math.Min(start+12000,end)));
            data["sectionEnd"]=end;
            return data;
        }
    }
}
