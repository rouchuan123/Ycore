using System;
using System.Linq;
using System.Xml.Linq;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        string objectStamp,objectId;
        object ObjectList(Map args){
            int start=Math.Max(1,Convert.ToInt32(args["start"]));
            var list=new List<object>();
            int total;
            var kind=args.Str("kind");
            switch(kind){
                case "equations":total=doc.OMaths.Count;break;
                case "fields":total=doc.Fields.Count;break;
                case "pictures":total=doc.InlineShapes.Count;break;
                case "cells":total=doc.Tables[Convert.ToInt32(args["table"])].Range.Cells.Count;break;
                case "tables":total=doc.Tables.Count;break;
                case "bookmarks":total=doc.Bookmarks.Count;break;
                case "contents":total=doc.TablesOfContents.Count;break;
                case "sections":total=doc.Sections.Count;break;
                default:throw new InvalidOperationException("对象类别无效");
            }
            for(int i=start;i<=Math.Min(start+19,total);i++){
                switch(kind){
                    case "equations":{
                        var m=doc.OMaths[i];
                        list.Add(new {i,start=m.Range.Start,end=m.Range.End,expression=m.Range.Text,functions=m.Functions.Count});
                        break;
                    }
                    case "fields":{
                        var field=doc.Fields[i];
                        var code=field.Code.Text.Trim();
                        var tag=code.Split(' ')[0];
                        bool safe=new[]{"REF","PAGEREF","SEQ","CITATION","BIBLIOGRAPHY","TOC","STYLEREF"}.Contains(tag);
                        list.Add(new {i,start=field.Result.Start,kind=field.Type.ToString(),code=safe?code:"受保护的域",value=field.Result.Text});
                        break;
                    }
                    case "pictures":{
                        var picture=doc.InlineShapes[i];
                        list.Add(new {i,start=picture.Range.Start,widthPt=picture.Width,heightPt=picture.Height,alt=picture.AlternativeText});
                        break;
                    }
                    case "cells":{
                        var cell=doc.Tables[Convert.ToInt32(args["table"])].Range.Cells[i];
                        string value=cell.Range.Text.TrimEnd('\a','\r');
                        list.Add(new {i,row=cell.RowIndex,column=cell.ColumnIndex,text=value.Length<=2000?value:value.Substring(0,2000),truncated=value.Length>2000});
                        break;
                    }
                    case "tables":{
                        var table=doc.Tables[i];
                        var range=table.Range;
                        var simple=SimpleGrid(table);
                        var preview=range.Text??"";
                        var before=doc.Range(Math.Max(0,range.Start-120),range.Start).Text;
                        list.Add(new {i,start=range.Start,end=range.End,uniform=simple,cells=range.Cells.Count,
                            rows=simple?(int?)table.Rows.Count:null,columns=simple?(int?)table.Columns.Count:null,
                            before,preview=preview.Substring(0,Math.Min(300,preview.Length)),truncated=preview.Length>300});
                        break;
                    }
                    case "bookmarks":{
                        var mark=doc.Bookmarks[i];
                        list.Add(new {i,name=mark.Name,start=mark.Range.Start,end=mark.Range.End});
                        break;
                    }
                    case "contents":{
                        var toc=doc.TablesOfContents[i];
                        list.Add(new {i,start=toc.Range.Start,end=toc.Range.End,upper=toc.UpperHeadingLevel,lower=toc.LowerHeadingLevel});
                        break;
                    }
                    case "sections":{
                        var section=doc.Sections[i];
                        var setup=section.PageSetup;
                        var header=section.Headers[Word.WdHeaderFooterIndex.wdHeaderFooterPrimary];
                        var footer=section.Footers[Word.WdHeaderFooterIndex.wdHeaderFooterPrimary];
                        list.Add(new {i,start=section.Range.Start,end=section.Range.End,header=header.Exists?header.Range.Text:"",
                            footer=footer.Exists?footer.Range.Text:"",widthMm=setup.PageWidth*25.4/72,heightMm=setup.PageHeight*25.4/72,
                            topMm=setup.TopMargin*25.4/72,bottomMm=setup.BottomMargin*25.4/72,leftMm=setup.LeftMargin*25.4/72,rightMm=setup.RightMargin*25.4/72});
                        break;
                    }
                }
            }
            objectStamp=FormatStamp();objectId=Guid.NewGuid().ToString("N");
            return new {total,list,snapshot=objectId};
        }
        Word.Range Point(Map args){
            var r=Resolve(args.Str("ref")).Range.Duplicate;
            if(r.Start!=r.End)throw new InvalidOperationException("请将光标放在空插入点");
            SafeRange(r);
            return r;
        }
        static string Label(Map args){
            string label=args.Str("label");
            if(!new[]{"图","表","公式"}.Contains(label))throw new InvalidOperationException("题注类别无效");
            return label;
        }
        static Word.WdLineWidth BorderWidth(Map args,string name,float fallback){
            var value=args.ContainsKey(name)?Convert.ToSingle(args[name]):fallback;
            if(!new[]{.5f,.75f,1f,1.5f,2.25f,3f}.Contains(value))throw new InvalidOperationException("边框宽度不支持");
            return (Word.WdLineWidth)(int)(value*8);
        }
        // Word can report Uniform=false for a rectangular table. Verify both
        // the live cell count and the saved grid before addressing cells by index.
        internal static bool SimpleGrid(Word.Table table){
            try {
                var range=table.Range;
                if(table.NestingLevel!=1||range.Tables.Count!=1)return false;
                int rows=table.Rows.Count,cols=table.Columns.Count;
                if(rows<1||cols<1||range.Cells.Count!=(long)rows*cols)return false;
                XNamespace w="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
                var body=XDocument.Parse(range.WordOpenXML).Descendants(w+"body").Single();
                var grid=body.Descendants(w+"tbl").Single();
                if(grid.Element(w+"tblGrid").Elements(w+"gridCol").Count()!=cols)return false;
                var lines=grid.Elements(w+"tr").ToList();
                if(lines.Count!=rows||lines.Any(r=>r.Elements(w+"tc").Count()!=cols))return false;
                return !grid.Descendants().Any(e=>e.Name==w+"vMerge"||e.Name==w+"hMerge"||
                    e.Name==w+"gridSpan"||e.Name==w+"gridBefore"||e.Name==w+"gridAfter");
            }catch(Exception){return false;}
        }
        object ThreeLines(int index,Map args){
            var table=doc.Tables[index];
            if(!SimpleGrid(table)||table.Rows.Count<2||
                table.Range.Revisions.Count>0||table.Range.ContentControls.Count>0||table.Range.Cells.Count!=table.Rows.Count*table.Columns.Count)
                throw new InvalidOperationException("三线表仅支持两行以上、无嵌套或合并的普通表格");
            string before=table.Range.Text;
            var outside=BorderWidth(args,"outerPt",1.5f);
            var inside=BorderWidth(args,"innerPt",.75f);
            var top=Word.WdBorderType.wdBorderTop;
            var bottom=Word.WdBorderType.wdBorderBottom;
            var header=table.Rows[1];
            table.Borders.Enable=0;
            foreach(var border in new[]{table.Borders[top],table.Borders[bottom],header.Borders[bottom]}){
                border.LineStyle=Word.WdLineStyle.wdLineStyleSingle;
                border.Color=Word.WdColor.wdColorBlack;
            }
            table.Borders[top].LineWidth=outside;
            table.Borders[bottom].LineWidth=outside;
            header.Borders[bottom].LineWidth=inside;
            if(Enabled(args,"repeatHeader"))header.HeadingFormat=-1;
            bool ok=before==table.Range.Text&&table.Borders[top].LineWidth==outside&&
                table.Borders[bottom].LineWidth==outside&&header.Borders[bottom].LineWidth==inside&&
                table.Borders[Word.WdBorderType.wdBorderVertical].LineStyle==Word.WdLineStyle.wdLineStyleNone&&
                table.Borders[Word.WdBorderType.wdBorderLeft].LineStyle==Word.WdLineStyle.wdLineStyleNone&&
                table.Borders[Word.WdBorderType.wdBorderRight].LineStyle==Word.WdLineStyle.wdLineStyleNone&&
                (!Enabled(args,"repeatHeader")||header.HeadingFormat==-1);
            return new {verified=ok,rows=table.Rows.Count,columns=table.Columns.Count,repeatHeader=header.HeadingFormat==-1};
        }
        object ComposeLatex(Map args,string text,int index,Word.UndoRecord undo){
            if(text.Length>2000||Regex.IsMatch(text,@"[\x00-\x1f]"))throw new FormatException();
            XElement markup;
            try{markup=EquationMarkup.Parse(text);}
            catch(FormatException){return new {execution_status="not_applied",reason="LaTeX 语法或命令不支持，请修正表达式。"};}
            var scratch=doc.Application.Documents.Add(Visible:false);
            try{
                scratch.TrackRevisions=false;
                scratch.Content.InsertXML(EquationMarkup.Package(new[]{markup}));
                var source=scratch.Paragraphs.First.Range;
                if(source.OMaths.Count!=1||!EquationMarkup.Matches(markup,source.WordOpenXML))
                    return new {execution_status="not_applied",reason="原生公式预检失败，请检查表达式。"};
                if(doc.Application.ActiveWindow.Hwnd!=hwnd||objectStamp!=FormatStamp())
                    throw new InvalidOperationException("窗口或文档已变化");
                Editable();
                var range=index==0?Point(args):doc.OMaths[index].Range.Duplicate;
                if(index!=0&&(range.Text!=args.Str("original")||range.Fields.Count+range.Bookmarks.Count+
                    range.Comments.Count+range.ContentControls.Count+range.Revisions.Count>0||
                    range.ParentContentControl!=null||range.OMaths.Count!=1))
                    throw new InvalidOperationException("原公式已变化或受保护");
                int start=range.Start,total=doc.OMaths.Count;
                var paragraph=range.Paragraphs.First.Range;
                string left=doc.Range(paragraph.Start,start).Text??"",right=doc.Range(range.End,paragraph.End).Text??"";
                BeginGroup(undo,"编辑原生公式");
                try{
                    range.FormattedText=source.OMaths[1].Range.FormattedText;
                    var result=doc.Range(start,start+1).Paragraphs.First.Range;
                    var item=result.OMaths.Cast<Word.OMath>().Single(x=>x.Range.Start==start);
                    bool verified=doc.OMaths.Count==total+(index==0?1:0)&&EquationMarkup.Matches(markup,item.Range.WordOpenXML)
                        &&(doc.Range(result.Start,start).Text??"")==left&&(doc.Range(item.Range.End,result.End).Text??"")==right;
                    return new {verified,expression=item.Range.Text,functions=item.Functions.Count};
                }finally{targets.Clear();undo.EndCustomRecord();}
            }finally{((Word._Document)scratch).Close(Word.WdSaveOptions.wdDoNotSaveChanges);}
        }
        object Compose(Map args){
            Editable();
            string operation=args.Str("action");
            if(objectId==null||objectId!=args.Str("snapshot")||objectStamp!=FormatStamp())
                throw new InvalidOperationException("对象快照已过期，请重新读取");
            objectId=null;
            var undo=doc.Application.UndoRecord;
            if(undo.IsRecordingCustomRecord||doc.TrackRevisions)throw new InvalidOperationException("此操作请在未开启 Word 跟踪的副本中处理");
            int index=args.ContainsKey("index")?Convert.ToInt32(args["index"]):0;
            var text=Clean(args.Str("text"));
            var bookmark=args.Str("bookmark");
            if(bookmark!=""&&!Regex.IsMatch(bookmark,@"^[A-Za-z][A-Za-z0-9_]{0,39}$"))throw new InvalidOperationException("书签名需以英文字母开头，最长 40 个字符");
            if(operation=="replaceEquation"&&(index<1||index>doc.OMaths.Count))
                throw new InvalidOperationException("指定的原生公式不存在，普通公式文本需要先转换。");
            if((operation=="insertEquation"||operation=="replaceEquation")&&text.Contains("\\")){
                return ComposeLatex(args,text,operation=="insertEquation"?0:index,undo);
            }
            BeginGroup(undo,"学术编辑");
            try {
                if(operation=="threeLineTable")return ThreeLines(index,args);
                if(operation=="setCell"){
                    var table=doc.Tables[Convert.ToInt32(args["table"])];
                    if(!SimpleGrid(table)||text.Contains("\r")||!args.ContainsKey("text")||!args.ContainsKey("original"))
                        throw new InvalidOperationException("仅支持普通表格中的单段文字");
                    var cell=table.Range.Cells[index];
                    var content=cell.Range.Duplicate;
                    if(content.Text!=args.Str("original")+"\r\a")throw new InvalidOperationException("单元格文字已改变");
                    content.End--;
                    SafeRange(content);
                    content.Text=text;
                    return new {verified=cell.Range.Text==text+"\r\a",value=cell.Range.Text.TrimEnd('\r','\a')};
                }
                if(operation=="updateContents"){
                    var toc=doc.TablesOfContents[index];
                    toc.Update();
                    return new {verified=toc.Range.End>toc.Range.Start,entries=toc.Range.Paragraphs.Count};
                }
                if(operation=="replaceEquation"){
                    if(text.Length==0||text.Contains("\r")||text.Contains("\\"))throw new InvalidOperationException("请提供单行 Word UnicodeMath 线性公式");
                    var math=doc.OMaths[index];
                    var range=math.Range.Duplicate;
                    if(range.Text!=args.Str("original")||range.Fields.Count+range.Bookmarks.Count+range.Comments.Count+
                       range.ContentControls.Count+range.Revisions.Count>0||range.ParentContentControl!=null||range.OMaths.Count!=1)
                        throw new InvalidOperationException("公式原文不一致或含有受保护对象");
                    var total=doc.OMaths.Count;
                    int start=range.Start;
                    math.Linearize();
                    range=doc.OMaths[index].Range.Duplicate;
                    range.Delete();
                    range=doc.Range(start,start);
                    range.Text=text;
                    if(doc.Range(start,start+text.Length).Text!=text)throw new InvalidOperationException("公式文字回读异常，请检查 Word");
                    range=doc.Range(start,start+text.Length);
                    if(range.OMaths.Count==0)doc.OMaths.Add(range);
                    var rewritten=doc.OMaths[index];
                    rewritten.BuildUp();
                    return new {verified=doc.OMaths.Count==total&&rewritten.Range.Start==start&&rewritten.Range.Text.Length>0,
                        expression=rewritten.Range.Text,functions=rewritten.Functions.Count};
                }
                if(operation=="insertContents"){
                    var point=Point(args);
                    if(doc.TablesOfContents.Count!=0||point.Paragraphs.First.Range.Text!="\r"||point.Tables.Count!=0)
                        throw new InvalidOperationException("请在无目录文档的空白正文段中插入目录");
                    var toc=doc.TablesOfContents.Add(point,UseHeadingStyles:true,UpperHeadingLevel:1,LowerHeadingLevel:3,
                        IncludePageNumbers:true,UseHyperlinks:true);
                    toc.Update();
                    return new {verified=doc.TablesOfContents.Count==1,entries=toc.Range.Paragraphs.Count};
                }
                if(operation=="insertEquation"){
                    var point=Point(args);
                    if(text.Length==0||text.Contains("\r")||text.Contains("\\"))throw new InvalidOperationException("请提供单行 Word UnicodeMath 线性公式");
                    int before=doc.OMaths.Count;
                    point.Text=text;
                    var inserted=doc.OMaths.Add(point);
                    inserted.OMaths[1].BuildUp();
                    return new {verified=doc.OMaths.Count==before+1,expression=inserted.Text};
                }
                if(operation=="insertReference"){
                    var point=Point(args);
                    if(!doc.Bookmarks.Exists(bookmark))throw new InvalidOperationException("未找到引用目标书签");
                    var field=doc.Fields.Add(point,Word.WdFieldType.wdFieldRef,bookmark+@" \h",true);
                    field.Update();
                    return new {verified=field.Type==Word.WdFieldType.wdFieldRef,value=field.Result.Text};
                }
                if(operation=="caption"){
                    var label=Label(args);
                    if(text.Contains("\r")||bookmark==""||doc.Bookmarks.Exists(bookmark))throw new InvalidOperationException("请指定单行题注和新的唯一书签名");
                    Word.Range point;
                    if(label=="表"){
                        var table=doc.Tables[index];
                        point=table.Range.Duplicate;
                        if(table.NestingLevel!=1||point.Tables.Count>1)throw new InvalidOperationException("暂不处理嵌套表格");
                        int pos=point.Start;
                        // InsertParagraphBefore on a table actually creates a paragraph
                        // in the first cell. Let Word allocate its own caption paragraph.
                        string original=table.Range.Text;
                        point.InsertCaption(Word.WdCaptionLabelID.wdCaptionTable,Title:"",Position:Word.WdCaptionPosition.wdCaptionPositionAbove);
                        int boundary=table.Range.Start;
                        if(boundary<=pos||table.Range.Text!=original)throw new InvalidOperationException("表题位置异常，请撤销本组修改");
                        var caption=doc.Range(pos,boundary-1);
                        if(caption.Paragraphs.Count!=1||caption.Tables.Count!=0||caption.Fields.Count!=1||
                            caption.Fields[1].Type!=Word.WdFieldType.wdFieldSequence)
                            throw new InvalidOperationException("Word 生成了非标准表题，请撤销本组修改");
                        caption.Text="";
                        point=doc.Range(pos,pos);
                    }else{
                        var r=label=="图"?doc.InlineShapes[index].Range:doc.OMaths[index].Range;
                        var p=r.Paragraphs.First.Range;
                        if(p.Start!=r.Start||p.End!=r.End+1)throw new InvalidOperationException("仅支持单独占一段的图片或公式");
                        int pos=p.End;
                        p.InsertParagraphAfter();
                        point=doc.Range(pos,pos);
                    }
                    int at=point.Start;
                    point.Text=label+" ";
                    point.Collapse(Word.WdCollapseDirection.wdCollapseEnd);
                    var field=doc.Fields.Add(point,Word.WdFieldType.wdFieldSequence,label+@" \* ARABIC",true);
                    field.Update();
                    int last=field.Result.End+1;
                    doc.Range(last,last).Text=" "+text;
                    doc.Bookmarks.Add(bookmark,doc.Range(at,last));
                    bool placed=label=="表"?last<doc.Tables[index].Range.Start:
                        at>=(label=="图"?doc.InlineShapes[index].Range.End:doc.OMaths[index].Range.End);
                    return new {verified=placed&&doc.Bookmarks.Exists(bookmark)&&field.Type==Word.WdFieldType.wdFieldSequence,value=field.Result.Text};
                }
                if(operation=="resizePicture"){
                    var picture=doc.InlineShapes[index];
                    float width=Convert.ToSingle(args["widthPt"]);
                    var setup=picture.Range.Sections[1].PageSetup;
                    if(width<5||width>setup.PageWidth-setup.LeftMargin-setup.RightMargin)throw new InvalidOperationException("宽度超出正文区域");
                    picture.LockAspectRatio=Microsoft.Office.Core.MsoTriState.msoTrue;
                    picture.Width=width;
                    return new {verified=Math.Abs(picture.Width-width)<0.5,widthPt=picture.Width};
                }
                if(operation=="refreshReferences"){
                    int updated=0;
                    foreach(Word.Field field in doc.Fields){
                        if(field.Type!=Word.WdFieldType.wdFieldRef&&field.Type!=Word.WdFieldType.wdFieldPageRef&&field.Type!=Word.WdFieldType.wdFieldSequence)continue;
                        if(!field.Locked&&field.Update())updated++;
                    }
                    return new {updated};
                }
                throw new InvalidOperationException("不支持此对象操作");
            }finally{targets.Clear();undo.EndCustomRecord();}
        }
    }
}
