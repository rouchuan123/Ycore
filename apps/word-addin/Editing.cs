using System;
using System.Collections.Generic;
using System.Linq;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        sealed class Change {
            internal Word.Range Range;
            internal string Text;
        }
        static string Clean(string raw){
            var text=raw.Replace("\r\n","\r").Replace("\n","\r");
            if(text.Length>30000||text.Any(ch=>char.IsControl(ch)&&ch!='\r'&&ch!='\t'))
                throw new InvalidOperationException("修改文字长度或字符不受支持");
            return text;
        }
        static bool Mixed(Word.Range r){
            if(r.Start==r.End)return false;
            var font=r.Font;
            return font.Size==9999999||font.Bold==9999999||font.Italic==9999999||
                font.Subscript==9999999||font.Superscript==9999999||
                (int)font.Underline==9999999||(int)font.Color==9999999||
                (int)r.HighlightColorIndex==9999999;
        }
        // Shrink a mixed-style replacement to its changed span. Validate the
        // Word position projection and text-element boundaries before writing.
        static string Narrow(Word.Range range,string replacement){
            var original=range.Text??"";
            if(original.Length!=range.End-range.Start||original==replacement||original.Contains("\r")||
               replacement.Contains("\r"))return replacement;
            int prefix=0,suffix=0;
            int limit=Math.Min(original.Length,replacement.Length);
            while(prefix<limit&&original[prefix]==replacement[prefix])prefix++;
            var left=new HashSet<int>(System.Globalization.StringInfo.ParseCombiningCharacters(original)){original.Length};
            var right=new HashSet<int>(System.Globalization.StringInfo.ParseCombiningCharacters(replacement)){replacement.Length};
            while(prefix>0&&(!left.Contains(prefix)||!right.Contains(prefix)))prefix--;
            while(suffix<limit-prefix&&original[original.Length-1-suffix]==replacement[replacement.Length-1-suffix])suffix++;
            while(suffix>0&&(!left.Contains(original.Length-suffix)||!right.Contains(replacement.Length-suffix)))suffix--;
            if(prefix+suffix==0)return replacement;
            int start=range.Start;
            range.SetRange(start+prefix,start+original.Length-suffix);
            if((range.Text??"")!=original.Substring(prefix,original.Length-prefix-suffix))
                throw new InvalidOperationException("无法精确定位混合格式文字，请缩小选区。");
            return replacement.Substring(prefix,replacement.Length-prefix-suffix);
        }
        static void SafeRange(Word.Range r,bool uniform=false){
            if(r.Paragraphs.Count!=1||(r.Text??"").Contains("\a"))
                throw new InvalidOperationException("请逐段修改，避免跨越段落和单元格");
            var p=r.Paragraphs.First.Range;
            if(p.Fields.Count+r.OMaths.Count+p.Hyperlinks.Count+p.Bookmarks.Count+p.Footnotes.Count+
                p.Endnotes.Count+p.InlineShapes.Count+p.ContentControls.Count+p.Comments.Count>0||
                r.ParentContentControl!=null||r.get_Information(Word.WdInformation.wdInFieldCode).Equals(true)||
                r.get_Information(Word.WdInformation.wdInFieldResult).Equals(true))
                throw new InvalidOperationException("这段包含受保护的文档对象，请保留为建议。");
            if(r.Start==r.End&&p.OMaths.Count>0){
                foreach(Word.OMath math in p.OMaths)
                    if(r.Start>=math.Range.Start&&r.Start<=math.Range.End)
                        throw new InvalidOperationException("插入点紧邻数学对象，请使用公式工具。");
            }
            if(!uniform&&Mixed(r))
                throw new InvalidOperationException("选区包含混合格式，请只修改需要替换的词句。");
        }
        Change PrepareChange(Map args){
            var target=Resolve(args.Str("ref"));
            var range=target.Range.Duplicate;
            if(target.Text!=args.Str("original"))throw new InvalidOperationException("预览和原文不一致");
            if(target.Text.EndsWith("\r")&&range.End>range.Start)range.End--;
            string text=Clean(args.Str("text"));
            if(target.Parent!=null&&text.Contains("\r"))throw new InvalidOperationException("逐段改写必须保留原有段落数。");
            bool uniform=false;
            switch(args.Str("action")){
                case "insertAfter":range.Collapse(Word.WdCollapseDirection.wdCollapseEnd);break;
                case "insertBefore":range.Collapse(Word.WdCollapseDirection.wdCollapseStart);break;
                case "replace":
                    uniform=!Mixed(range);
                    if(!uniform)text=Narrow(range,text);
                    break;
                default:throw new InvalidOperationException("编辑方式无效");
            }
            SafeRange(range,uniform);
            return new Change{Range=range,Text=text};
        }
        object Patch(Map[] changes,bool track){
            Editable();
            if(changes.Length<1||changes.Length>50)throw new InvalidOperationException("每批支持 1 到 50 处修改");
            var items=changes.Select(PrepareChange).OrderByDescending(c=>c.Range.Start).ToArray();
            for(int i=1;i<items.Length;i++)
                if(items[i].Range.End>items[i-1].Range.Start||items[i].Range.Start==items[i-1].Range.Start)
                    throw new InvalidOperationException("目标范围重叠，未写入");
            var undo=doc.Application.UndoRecord;
            bool tracked=doc.TrackRevisions;
            if(undo.IsRecordingCustomRecord)throw new InvalidOperationException("其他操作正在占用撤销组");
            BeginGroup(undo,"文字编辑");
            var receipts=new List<object>();
            bool verified=true;
            try {
                if(track&&!tracked)doc.TrackRevisions=true;
                targets.Clear();
                foreach(var item in items){
                    int start=item.Range.Start;
                    item.Range.Text=item.Text;
                    var actual=item.Range.Text??"";
                    verified=actual==item.Text;
                    receipts.Add(new {start,verified,readback=actual});
                    if(!verified)break;
                }
                return new {applied=receipts.Count,requested=items.Length,tracked=doc.TrackRevisions,verified,receipts};
            }catch(Exception){
                throw new InvalidOperationException("已回读 "+receipts.Count+" 项，可能部分执行，请检查 Word 后再操作。");
            }finally{
                try{if(doc.TrackRevisions!=tracked)doc.TrackRevisions=tracked;}
                finally{undo.EndCustomRecord();}
            }
        }
        object Locate(Map args){
            var r=Resolve(args.Str("ref")).Range;
            if(doc.Application.ActiveWindow.Hwnd!=hwnd)throw new InvalidOperationException("请切回目标窗口。");
            window.ScrollIntoView(r,true);
            r.Select();
            return new {start=r.Start,end=r.End};
        }
        object Comment(Map args){
            Editable();
            var t=Resolve(args.Str("ref"));
            var note=Clean(args.Str("text"));
            if(note.Trim().Length==0||t.Text!=args.Str("original"))throw new InvalidOperationException("内容无效");
            var undo=doc.Application.UndoRecord;
            if(undo.IsRecordingCustomRecord)throw new InvalidOperationException("当前无法独立撤销");
            BeginGroup(undo,"添加批注");
            Word.Comment comment;
            try{comment=doc.Comments.Add(t.Range.Duplicate,note);}
            finally{undo.EndCustomRecord();}
            targets.Clear();
            return new {index=comment.Index,verified=comment.Range.Text==note};
        }
        object Review(Map args){
            int start=Math.Max(1,Convert.ToInt32(args["start"]));
            bool notes=args.Str("type")=="comments";
            int total=notes?doc.Comments.Count:doc.Revisions.Count;
            var list=new List<object>();
            for(int i=start;i<=Math.Min(total,start+19);i++){
                if(notes){
                    var c=doc.Comments[i];
                    list.Add(new {index=i,text=c.Range.Text,source=c.Scope.Text,start=c.Scope.Start});
                }else{
                    var v=doc.Revisions[i];
                    list.Add(new {index=i,kind=v.Type.ToString(),text=v.Range.Text,start=v.Range.Start});
                }
            }
            return new {total,list};
        }
    }
}
