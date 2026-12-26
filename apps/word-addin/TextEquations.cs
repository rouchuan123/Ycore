using System;
using System.Linq;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        // Keep paragraph marks, whitespace and equation labels outside the OMath.
        static readonly Regex EquationLabel=new Regex(@"[ \t\u3000]+(?<label>[(（]\d+(?:[.．\-–－]\d+)*[)）])\s*$");
        sealed class TextEquation {
            public Word.Range Range;
            public System.Xml.Linq.XElement Math;
            public string Nearby;
            public string Original,Expression,Label,Suffix,Prefix;
        }
        List<TextEquation> pendingEquations;
        string equationTicket,equationDocument;
        static readonly Regex InlineMath=new Regex(@"(?<![A-Za-z0-9_\\])(?:(?:hat|overline)\([A-Za-zα-ωΑ-Ω]+\)|[A-Za-zα-ωΑ-Ωℒ])(?:[_^](?:\([^()\r\n]{1,32}\)|\{[^{}\r\n]{1,32}\}|[A-Za-zα-ωΑ-Ω∗0-9])){1,2}(?:=\d+(?:\.\d+)?)?(?![A-Za-z0-9_^])|\$[^$\r\n]{1,256}\$");
        static void CheckMathTarget(Word.Range range){
            if(range.OMaths.Count!=0||range.Revisions.Count!=0||range.Fields.Count!=0||range.Paragraphs.Count!=1||
               range.ParentContentControl!=null||range.Hyperlinks.Count!=0||range.Comments.Count!=0||
               range.Bookmarks.Count!=0||range.InlineShapes.Count!=0||range.Footnotes.Count!=0||range.Endnotes.Count!=0||
               range.ContentControls.Count!=0||range.get_Information(Word.WdInformation.wdInFieldCode).Equals(true)||
               range.get_Information(Word.WdInformation.wdInFieldResult).Equals(true)||Mixed(range))
                throw new InvalidOperationException("范围内有已有公式、混合格式或受保护对象。");
        }
        TextEquation MathTarget(Word.Range range,string text,string label,string expression){
            if(text.Length==0||text.Length>2000||expression.Length==0||expression.Length>2000||
               Regex.IsMatch(text+expression,@"[\u3400-\u9fff\x00-\x1f]")||range.Text!=text)throw new FormatException();
            var math=EquationMarkup.Parse(expression);
            CheckMathTarget(range);
            var p=range.Paragraphs.First.Range;
            return new TextEquation{Range=range.Duplicate,Nearby=Surroundings(range),Math=math,Original=text,Expression=expression,Label=label,
                Prefix=doc.Range(p.Start,range.Start).Text??"",Suffix=doc.Range(range.End,p.End).Text??""};
        }
        object FindTextEquations(Map args){
            equationTicket=null;
            var items=new List<TextEquation>();
            int skipped=0;
            var rejected=new List<object>();
            string scope=args.Str("scope");
            bool inline=scope=="inline",all=scope=="all";
            if(args.ContainsKey("targets")){
                foreach(Map request in (System.Collections.IEnumerable)args["targets"]){
                    var target=Resolve(request.Str("ref"));
                    var expression=request.Str("expression");
                    var r=target.Range;
                    string label="位置 "+r.Start;
                    var suffix=doc.Range(r.End,r.Paragraphs.First.Range.End).Text??"";
                    var number=EquationLabel.Match(suffix.TrimEnd('\r','\a'));
                    if(number.Success&&number.Index==0)label=number.Groups["label"].Value;
                    try{
                        if(items.Any(x=>x.Range.Start<r.End&&x.Range.End>r.Start))
                            throw new InvalidOperationException("目标与同批其他范围重叠");
                        items.Add(MathTarget(r,target.Text,label,expression==""?target.Text:expression));
                    }catch(FormatException){
                        skipped++;rejected.Add(new {index=items.Count+skipped,label,reason="原文范围无效或表达式语法不支持"});
                    }catch(InvalidOperationException ex){
                        skipped++;rejected.Add(new {index=items.Count+skipped,label,reason=ex.Message});
                    }
                }
            }else foreach(var row in Scan(true)){
                if(row.text.Length==0||row.kind=="reference"||row.kind=="heading"||
                   Regex.IsMatch(row.text,@"^(?:https?://|www\.|[A-Za-z]:\\)",RegexOptions.IgnoreCase))continue;
                bool numbered=EquationLabel.IsMatch(row.text);
                bool standalone=numbered||((scope=="display"||all)&&Regex.IsMatch(row.text,@"[=√∑∫_^\\<>≤≥]")&&!Regex.IsMatch(row.text,@"[\u3400-\u9fff]"));
                if(!standalone&&(!(inline||all)||!InlineMath.IsMatch(row.text)))continue;
                if(standalone&&inline)continue;
                if(standalone&&!numbered&&Regex.IsMatch(row.text,@"[A-Za-z]{3,}\s+[A-Za-z]{3,}|://|@"))continue;
                var paragraph=doc.Range(row.start,row.end);
                string raw=paragraph.Text??"";
                string line=raw.TrimEnd('\r','\a','\n',' ','\t','　');
                if(standalone){
                    if(paragraph.OMaths.Count!=0)continue;
                    var match=EquationLabel.Match(line);
                    int offset=line.Length-line.TrimStart().Length;
                    int end=match.Success?match.Index:line.Length;
                    if(end<=offset||numbered&&!match.Success)continue;
                    string text=line.Substring(offset,end-offset);
                    if(!Regex.IsMatch(text,@"[=√∑∫_^\\<>≤≥+×÷/α-ωΑ-Ω]"))continue;
                    try{items.Add(MathTarget(doc.Range(row.start+offset,row.start+end),text,match.Success?match.Groups["label"].Value:"位置 "+row.start,text));}
                    catch(FormatException){skipped++;}
                    catch(InvalidOperationException){skipped++;}
                }else{
                    if(raw.Length!=row.end-row.start){skipped++;continue;}
                    foreach(Match m in InlineMath.Matches(line)){
                        var range=doc.Range(row.start+m.Index,row.start+m.Index+m.Length);
                        if(range.OMaths.Count!=0)continue;
                        try{items.Add(MathTarget(range,m.Value,"位置 "+range.Start,m.Value));}
                        catch(FormatException){skipped++;}
                        catch(InvalidOperationException){skipped++;}
                        if(items.Count==50)break;
                    }
                }
                if(items.Count==50)break;
            }
            pendingEquations=items;
            equationDocument=Key;
            equationTicket=Guid.NewGuid().ToString("N");
            return new {ticket=equationTicket,skipped,rejected,limitReached=!args.ContainsKey("targets")&&items.Count==50,
                items=items.Select(x=>new {text=x.Original,label=x.Label,expression=x.Expression}).ToArray()};
        }
        object CheckEquationRanges(TextEquation[] selected){
            foreach(var item in selected){
                var range=item.Range;
                if(range.Document!=doc||range.StoryType!=Word.WdStoryType.wdMainTextStory||
                    range.Text!=item.Original||range.Paragraphs.First.Range.Text!=item.Prefix+item.Original+item.Suffix||
                    Surroundings(range)!=item.Nearby||range.Paragraphs.First.Range.Revisions.Count!=0 )
                    return new {execution_status="not_applied",reason=item.Label+" 的原文、编号或邻近文字已变化。",retryable=true};
                try{CheckMathTarget(range);}catch(InvalidOperationException ex){
                    return new {execution_status="not_applied",reason=item.Label+" "+ex.Message,retryable=true};
                }
            }
            return null;
        }
        object ConvertTextEquations(Map args){
            Editable();
            if(equationTicket==null||args.Str("ticket")!=equationTicket||equationDocument!=Key)
                return new {execution_status="not_applied",reason="原公式预览已失效或文档已另存。",retryable=false};
            equationTicket=null;
            var indices=((System.Collections.IEnumerable)args["indices"]).Cast<object>().Select(i=>Convert.ToInt32(i)).Distinct().ToArray();
            if(indices.Length==0||indices.Any(i=>i<0||i>=pendingEquations.Count))throw new InvalidOperationException("需要有效的公式选择。");
            var selected=indices.Select(i=>pendingEquations[i]).OrderByDescending(x=>x.Range.Start).ToArray();
            for(int i=1;i<selected.Length;i++)
                if(selected[i].Range.End>selected[i-1].Range.Start)
                    return new {execution_status="not_applied",reason="公式目标重叠。",retryable=false};
            var undo=doc.Application.UndoRecord;
            if(undo.IsRecordingCustomRecord||doc.TrackRevisions)return new {execution_status="not_applied",reason="请等待其他编辑完成，并在未开启 Word 修订的副本中转换。",retryable=false};
            var conflict=CheckEquationRanges(selected);
            if(conflict!=null)return conflict;
            int before=doc.OMaths.Count,done=0;
            var converted=new List<string>();
            var fitted=new List<string>();
            var scratch=doc.Application.Documents.Add(Visible:false);
            try{
                scratch.TrackRevisions=false;
                var ready=new Dictionary<TextEquation,Word.Range>();
                scratch.Content.InsertXML(EquationMarkup.Package(selected.Select(x=>x.Math)));
                int slot=0;
                foreach(var item in selected){
                    var src=scratch.Paragraphs[++slot].Range;
                    if(src.OMaths.Count!=1||!EquationMarkup.Matches(item.Math,src.WordOpenXML))
                        return new {execution_status="not_applied",reason=item.Label+" 数学结构预检未通过。",retryable=false};
                    var source=src.OMaths[1].Range.Duplicate;
                    var font=item.Range.Font;
                    if(font.Size>0&&font.Size<200)source.Font.Size=font.Size;
                    source.Font.Color=font.Color;
                    ready[item]=source.FormattedText;
                }
                if(doc.Application.ActiveWindow.Hwnd!=hwnd)return new {execution_status="not_applied",reason="请切回原窗口。",retryable=false};
                conflict=CheckEquationRanges(selected);
                if(conflict!=null)return conflict;
                var applied=new List<Word.OMath>();
                BeginGroup(undo,"转换公式文本");
                try{
                    foreach(var item in selected){
                        var range=item.Range.Duplicate;
                        int start=range.Start;
                        var source=ready[item];
                        var old=range.Paragraphs.First.Range;
                        string prefix=doc.Range(old.Start,start).Text??"",suffix=doc.Range(range.End,old.End).Text??"";
                        range.FormattedText=source;
                        var maths=doc.Range(start,start+1).Paragraphs.First.Range.OMaths;
                        Word.OMath math=null;
                        foreach(Word.OMath candidate in maths)
                            if(candidate.Range.Start==start){math=candidate;break;}
                        if(math==null)throw new InvalidOperationException("未生成独立公式");
                        var p=math.Range.Paragraphs.First.Range;
                        if(doc.OMaths.Count!=before+done+1||math.Range.Start!=start||String.IsNullOrEmpty(math.Range.Text)||
                           (doc.Range(p.Start,math.Range.Start).Text??"")!=prefix||(doc.Range(math.Range.End,p.End).Text??"")!=suffix)
                            throw new InvalidOperationException("编号或公式回读不一致");
                        if(Enabled(args,"fitDisplay")&&String.IsNullOrWhiteSpace(prefix)&&
                           (String.IsNullOrWhiteSpace(suffix)||EquationLabel.IsMatch(suffix))&&
                           item.Math.Descendants().Any(n=>new[]{"m","f","nary","rad"}.Contains(n.Name.LocalName))&&
                           p.ParagraphFormat.LineSpacingRule==Word.WdLineSpacing.wdLineSpaceExactly){
                            float minimum=p.ParagraphFormat.LineSpacing;
                            p.ParagraphFormat.LineSpacingRule=Word.WdLineSpacing.wdLineSpaceAtLeast;
                            p.ParagraphFormat.LineSpacing=minimum;
                            if(p.ParagraphFormat.LineSpacingRule!=Word.WdLineSpacing.wdLineSpaceAtLeast)
                                throw new InvalidOperationException("独立公式行高设置未生效");
                            fitted.Add(item.Label);
                        }
                        applied.Add(math);
                        converted.Add(item.Label);
                        done++;
                    }
                }catch(Exception){
                    throw new InvalidOperationException("转换中止，已核对 "+done+" 条。当前项可能已修改，请检查文档，可在 Word 撤销本组转换。");
                }finally{
                    targets.Clear();plan=null;objectId=null;pendingEquations=null;
                    undo.EndCustomRecord();
                }
                for(int i=0;i<selected.Length;i++)
                    if(!EquationMarkup.Matches(selected[i].Math,applied[i].Range.WordOpenXML))
                        throw new InvalidOperationException("数学结构回读不一致，请撤销本组转换。");
                converted.Reverse();
                return new {verified=true,converted=done,total=doc.OMaths.Count,labels=converted,minimumLineHeight=fitted,meaning="已核对原生数学结构、运算符、符号和编号。"};
            }finally{((Word._Document)scratch).Close(Word.WdSaveOptions.wdDoNotSaveChanges);}
        }
    }
}
