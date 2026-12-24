using System;
using System.Linq;
using System.Collections.Generic;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        static bool Enabled(Map rule,string field){
            return rule!=null&&rule.ContainsKey(field)&&rule[field] is bool&&(bool)rule[field];
        }
        static bool EmptyPart(Word.HeaderFooter part){
            if(!part.Exists)return true;
            var range=part.Range;
            return String.IsNullOrWhiteSpace(range.Text)&&range.Fields.Count==0&&range.Tables.Count==0&&
                range.InlineShapes.Count==0&&part.Shapes.Count==0&&range.ContentControls.Count==0;
        }
        static bool HasField(Word.Range range,Word.WdFieldType type){
            return range.Fields.Cast<Word.Field>().Any(f=>f.Type==type);
        }
        void ValidateRunning(Map rules,bool promote){
            if(rules==null)return;
            int first=SectionIndex(rules,"firstSection",1),body=SectionIndex(rules,"bodySection",first);
            if((doc.Sections.Count>1&&(!rules.ContainsKey("firstSection")||!rules.ContainsKey("bodySection")))||
                first<1||body<first||body>doc.Sections.Count)
                throw new InvalidOperationException("请先读取节信息，再指定排版起始节和正文起始节，封面应位于独立节。");
            if(rules.Str("header").Any(char.IsControl)||rules.Str("header").Length>160)
                throw new InvalidOperationException("页眉仅接受单行文字");
            if(!promote&&Enabled(rules,"chapter")){
                var heading=doc.Styles[Word.WdBuiltinStyle.wdStyleHeading1].NameLocal;
                if(!doc.Paragraphs.Cast<Word.Paragraph>().Any(p=>((Word.Style)p.get_Style()).NameLocal==heading))
                    throw new InvalidOperationException("请先将章名应用为 Word 内置标题 1 样式，再创建章节页眉。");
            }
        }
        static int SectionIndex(Map rules,string name,int fallback){
            return rules.ContainsKey(name)?Convert.ToInt32(rules[name]):fallback;
        }
        int Running(Map rules,bool apply){
            int first=SectionIndex(rules,"firstSection",1),body=SectionIndex(rules,"bodySection",first);
            int total=0;
            // Break links from the last target back to the first, before inserting
            // anything. Otherwise a new field can appear in an unaudited section.
            for(int i=doc.Sections.Count;i>=first;i--){
                var section=doc.Sections[i];
                var kinds=new List<Word.WdHeaderFooterIndex>{Word.WdHeaderFooterIndex.wdHeaderFooterPrimary};
                if(section.PageSetup.DifferentFirstPageHeaderFooter!=0)kinds.Add(Word.WdHeaderFooterIndex.wdHeaderFooterFirstPage);
                if(section.PageSetup.OddAndEvenPagesHeaderFooter!=0)kinds.Add(Word.WdHeaderFooterIndex.wdHeaderFooterEvenPages);
                int diff=0;
                foreach(var kind in kinds)diff+=RunningPart(section,kind,rules,apply,i,first,body);
                if(diff>0)total++;
            }
            return total;
        }
        int RunningPart(Word.Section section,Word.WdHeaderFooterIndex kind,Map rules,bool apply,int index,int first,int body){
            var header=section.Headers[kind];
            var footer=section.Footers[kind];
            var title=rules.Str("header");
            bool chapter=Enabled(rules,"chapter"),line=Enabled(rules,"rule");
            bool duplex=section.PageSetup.OddAndEvenPagesHeaderFooter!=0;
            if(duplex&&chapter){
                if(kind==Word.WdHeaderFooterIndex.wdHeaderFooterEvenPages)chapter=false;
                else title="";
            }
            bool roman=index<body;
            var numberStyle=roman?Word.WdPageNumberStyle.wdPageNumberStyleUppercaseRoman:Word.WdPageNumberStyle.wdPageNumberStyleArabic;
            bool restart=(index==first||index==body)&&(Enabled(rules,"restart")||first<body);
            bool top=title.Length>0||chapter||line;
            bool bottom=Enabled(rules,"pageNumber");
            bool headerOk=!top||(header.Exists&&header.Range.Text.TrimEnd('\r').StartsWith(title,StringComparison.Ordinal)&&
                (!chapter||HasField(header.Range,Word.WdFieldType.wdFieldStyleRef))&&
                (!line||header.Range.ParagraphFormat.Borders[Word.WdBorderType.wdBorderBottom].LineStyle!=Word.WdLineStyle.wdLineStyleNone)&&
                Math.Abs(header.Range.Font.Size-10.5f)<0.1);
            bool footerOk=!bottom||(footer.Exists&&HasField(footer.Range,Word.WdFieldType.wdFieldPage)&&
                footer.Range.ParagraphFormat.Alignment==Word.WdParagraphAlignment.wdAlignParagraphCenter&&
                Math.Abs(footer.Range.Font.Size-9)<0.1&&footer.Range.Font.NameAscii=="Times New Roman"&&
                footer.PageNumbers.NumberStyle==numberStyle&&
                (restart?(footer.PageNumbers.RestartNumberingAtSection&&footer.PageNumbers.StartingNumber==1):!footer.PageNumbers.RestartNumberingAtSection));
            if(!headerOk&&!EmptyPart(header))throw new InvalidOperationException("已有页眉包含内容，不会覆盖。");
            if(!footerOk&&!EmptyPart(footer))throw new InvalidOperationException("已有页脚包含内容，不会覆盖。");
            if(apply&&!headerOk){
                if(index>1&&header.LinkToPrevious)header.LinkToPrevious=false;
                header.Exists=true;
                var r=header.Range;
                r.Text=title+(chapter&&!duplex?"\t":"");
                header.Range.ParagraphFormat.Alignment=duplex?Word.WdParagraphAlignment.wdAlignParagraphCenter:Word.WdParagraphAlignment.wdAlignParagraphLeft;
                if(chapter){
                    var layout=section.PageSetup;
                    header.Range.ParagraphFormat.TabStops.ClearAll();
                    header.Range.ParagraphFormat.TabStops.Add(layout.PageWidth-layout.LeftMargin-layout.RightMargin-layout.Gutter,Word.WdTabAlignment.wdAlignTabRight);
                    var point=header.Range;
                    point.End--;point.Collapse(Word.WdCollapseDirection.wdCollapseEnd);
                    string style=doc.Styles[Word.WdBuiltinStyle.wdStyleHeading1].NameLocal;
                    header.Range.Fields.Add(point,Word.WdFieldType.wdFieldStyleRef,"\""+style+"\"",true).Update();
                }
                var range=header.Range;
                range.Font.NameFarEast="宋体";range.Font.Size=10.5f;
                if(line)range.ParagraphFormat.Borders[Word.WdBorderType.wdBorderBottom].LineStyle=Word.WdLineStyle.wdLineStyleSingle;
            }
            if(apply&&!footerOk){
                if(index>1&&footer.LinkToPrevious)footer.LinkToPrevious=false;
                footer.Exists=true;
                var point=footer.Range;
                point.Collapse(Word.WdCollapseDirection.wdCollapseStart);
                footer.Range.Fields.Add(point,Word.WdFieldType.wdFieldPage,"",true).Update();
                footer.Range.ParagraphFormat.Alignment=Word.WdParagraphAlignment.wdAlignParagraphCenter;
                footer.Range.Font.NameAscii="Times New Roman";footer.Range.Font.Size=9;
                footer.PageNumbers.NumberStyle=numberStyle;
                footer.PageNumbers.RestartNumberingAtSection=restart;
                if(restart){
                    footer.PageNumbers.StartingNumber=1;
                }
            }
            return headerOk&&footerOk?0:1;
        }
    }
}
