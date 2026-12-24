using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace YCore {
    internal sealed partial class WordEngine {
        static readonly Regex CitationGroup=new Regex(@"[\[［](?<ids>\s*\d{1,5}(?:\s*[,，、–—\-~至]\s*\d{1,5})*\s*)[\]］]");
        static readonly Regex CitationItem=new Regex(@"^(\d{1,5})(?:\s*[–—\-~至]\s*(\d{1,5}))?$");
        object CollectDois(){
            // Extract only identifiers and paragraph positions, never send the
            // surrounding bibliography to the metadata endpoint.
            var rows=Scan();
            var result=new List<object>();
            var pattern=new Regex(@"(?<![a-zA-Z0-9])10\.\d{4,9}/[-._;()/:a-zA-Z0-9]+");
            foreach(var row in rows){
                foreach(Match match in pattern.Matches(row.text)){
                    if(match.Length<=240)result.Add(new {value=match.Value,paragraphStart=row.start});
                    if(result.Count>=500)return new {items=result,truncated=true};
                }
            }
            return new {items=result,truncated=false};
        }
        object CheckCitations(){
            var entries=new HashSet<int>();
            var used=new HashSet<int>();
            var duplicate=new SortedSet<int>();
            var invalid=new List<int>();
            var rows=Scan();
            int heading=rows.FindIndex(r=>Regex.IsMatch(r.text,@"^(?:第\S+章\s*|[\d.]+\s*)?(参考文献|References|Bibliography)\s*$",RegexOptions.IgnoreCase));
            int end=heading<0?rows.Count:rows.FindIndex(heading+1,r=>r.level==1);
            if(end<0)end=rows.Count;
            int expanded=0;
            for(int i=0;i<rows.Count;i++){
                var row=rows[i];
                var matches=CitationGroup.Matches(row.text);
                if(matches.Count==0)continue;
                if((heading<0||i>heading&&i<end)&&matches[0].Index==0){
                    int number;
                    if(int.TryParse(matches[0].Groups["ids"].Value,out number)){
                        if(!entries.Add(number))duplicate.Add(number);
                        continue;
                    }
                }
                if(heading>=0&&i>=heading&&i<end)continue;
                foreach(Match match in matches){
                    foreach(var part in match.Groups["ids"].Value.Split(',','，','、')){
                        var span=CitationItem.Match(part.Trim());
                        if(!span.Success){invalid.Add(row.start);continue;}
                        int first=int.Parse(span.Groups[1].Value);
                        int last=span.Groups[2].Success?int.Parse(span.Groups[2].Value):first;
                        if(first<1||last<first||last-first>500){invalid.Add(row.start);continue;}
                        expanded+=last-first+1;
                        if(expanded>500000)throw new InvalidOperationException("引用过多，请分章核对");
                        for(int n=first;n<=last;n++)used.Add(n);
                    }
                }
            }
            return new {entryCount=entries.Count,citedCount=used.Count,
                missing=used.Except(entries).OrderBy(n=>n).ToArray(),
                unused=entries.Except(used).OrderBy(n=>n).ToArray(),
                duplicate=duplicate.ToArray(),invalidParagraphStarts=invalid.Distinct().Take(100).ToArray(),
                scope=heading<0?"未找到文献标题，暂将段首单编号视为条目，需人工复核":"仅核对正文方括号编号。自动列表、脚注和外部来源未核实"};
        }
    }
}
