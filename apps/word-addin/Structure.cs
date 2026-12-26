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
        List<Row> Scan(bool legacy=false){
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
                    rows.Add(Classify(pos,end,line.Trim(),false,0,legacy));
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
                var row=Classify(r.Start,r.End,text,table,level,legacy);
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
        static Row Classify(int start,int end,string text,bool table,int level,bool legacy){
                if(!legacy)return new Row{start=start,end=end,text=text,level=table?0:level,
                    kind=table?"table":text.Length==0?"blank":level>0?"heading":"body"};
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
        // Paragraph IDs are 1-based within this exact text and paragraph layout.
        string BlockVersion(List<Row> rows){
            return Hash(doc.Content.Text+"|"+String.Join(",",rows.Select(r=>r.start+"-"+r.end)));
        }
        object Blocks(Map args){
            var rows=Scan();
            int first=Convert.ToInt32(args["start"])-1;
            if(first<0||first>=rows.Count)throw new InvalidOperationException("段落序号超出范围");
            var items=new List<object>();
            int i=first,chars=0;
            for(;i<rows.Count&&items.Count<60;i++){
                var row=rows[i];
                if(chars>0&&chars+row.text.Length>12000)break;
                var range=doc.Range(row.start,row.end);
                var raw=(range.Text??"").TrimEnd('\r','\a');
                bool truncated=raw.Length>12000;
                string text=truncated?raw.Substring(0,12000):raw;
                var paragraph=range.Paragraphs.First;
                int level=(int)paragraph.OutlineLevel;
                items.Add(new {id=i+1,row.start,row.end,text,truncated,
                    outline=level>9?0:level,style=((Word.Style)paragraph.get_Style()).NameLocal,
                    table=(bool)range.Information[Word.WdInformation.wdWithInTable],nativeMath=range.OMaths.Count});
                chars+=text.Length;
            }
            return new {version=BlockVersion(rows),items,next=i<rows.Count?i+1:-1,total=rows.Count,
                readOnly=doc.ReadOnly,protectedDocument=doc.ProtectionType!=Word.WdProtectionType.wdNoProtection};
        }
        void AssignRoles(List<Row> rows,Map assignment){
            if(assignment.Str("version")!=BlockVersion(rows))
                throw new InvalidOperationException("文档内容或段落已变化，请重新读取并分类。");
            var used=new HashSet<int>();
            foreach(Map item in (System.Collections.IEnumerable)assignment["groups"]){
                var role=item.Str("role");
                if(!new[]{"heading1","heading2","heading3","body","caption","reference"}.Contains(role))
                    throw new InvalidOperationException("未知段落类别");
                foreach(var id in (System.Collections.IEnumerable)item["ids"]){
                    int i=Convert.ToInt32(id)-1;
                    if(i<0||i>=rows.Count||!used.Add(i))throw new InvalidOperationException("段落序号无效或重复");
                    var row=rows[i];
                    var range=doc.Range(row.start,row.end);
                    if(row.text.Length==0||row.kind=="equation"||(bool)range.Information[Word.WdInformation.wdWithInTable]||
                        range.ContentControls.Count!=0||range.ParentContentControl!=null||
                        doc.TablesOfContents.Cast<Word.TableOfContents>().Any(t=>range.Start<t.Range.End&&range.End<=t.Range.End))
                        throw new InvalidOperationException("第 "+(i+1)+" 段为空、表内、目录、独立公式或受保护段落。");
                    row.level=role.StartsWith("heading")?Int32.Parse(role.Substring(7)):0;
                    row.kind=row.level>0?"heading":role;
                }
            }
            for(int i=0;i<rows.Count;i++)if(!used.Contains(i)){rows[i].kind="excluded";rows[i].level=0;}
        }
        object HeadingGaps(Map args){
            int spaces=Convert.ToInt32(args["spaces"]);
            if(spaces<1||spaces>4)throw new InvalidOperationException("仅支持一到四个空格");
            var changes=new List<object>();
            int skipped=0;
            var rows=Scan(args.Child("assignment")==null);
            var prefixes=args.Child("prefixes");
            if(args.Child("assignment")!=null)AssignRoles(rows,args.Child("assignment"));
            foreach(var row in rows.Where(r=>r.level>0)){
                if(changes.Count>=50)break;
                int a,b;
                if(args.Child("assignment")!=null){
                    string prefix=prefixes==null?"":prefixes.Str((rows.IndexOf(row)+1).ToString());
                    if(String.IsNullOrWhiteSpace(prefix)||prefix.Trim()!=prefix||!row.text.StartsWith(prefix,StringComparison.Ordinal))
                        throw new InvalidOperationException("标题编号与段首不一致");
                    a=b=prefix.Length;
                    while(b<row.text.Length&&Char.IsWhiteSpace(row.text[b]))b++;
                    if(b==row.text.Length)throw new InvalidOperationException("编号后缺少标题");
                }else{
                    var match=Numbered.Match(row.text);
                    if(!match.Success){skipped++;continue;}
                    a=match.Groups["number"].Length;b=match.Groups["title"].Index;
                }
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
            var rows=Scan().Where(r=>r.start>=from&&r.text.Length>0&&r.kind!="table").Take(51).ToArray();
            var caption=doc.Styles[Word.WdBuiltinStyle.wdStyleCaption].NameLocal;
            foreach(var row in rows.Where(r=>r.level==0))
                if(((Word.Style)doc.Range(row.start,row.end).Paragraphs.First.get_Style()).NameLocal==caption)row.kind="caption";
            return new {items=rows.Take(50).Select(r=>new {label=r.text.Substring(0,Math.Min(100,r.text.Length)),start=r.start,kind=r.kind=="caption"?"题注":r.level>0?"章节":"段落"}).ToArray(),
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
            int first=Convert.ToInt32(args["first"]),last=Convert.ToInt32(args["last"]);
            if(args.Str("version")!=BlockVersion(rows)||first<1||last<first||last>rows.Count)
                throw new InvalidOperationException("文档已变化或章节范围无效，请重新读取");
            int end=rows[last-1].end;
            int start=Math.Max(rows[first-1].start,Convert.ToInt32(args["start"]));
            if(start>=end)throw new InvalidOperationException("已超出章节范围");
            var data=Snapshot(doc.Range(start,Math.Min(start+12000,end)));
            data["sectionEnd"]=end;
            return data;
        }
    }
}
