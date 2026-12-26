using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Windows.Forms;
using Word=Microsoft.Office.Interop.Word;
namespace YCore {
    using Map=System.Collections.Generic.Dictionary<string,object>;
    internal sealed partial class WordEngine {
        object Deliver(Map args) {
            var kind=args.Str("kind");
            if(kind=="save"){
                Editable();
                if(doc.Path=="")throw new InvalidOperationException("首次保存请先在 Word 中指定文件名，或选择创建副本。");
                doc.Save();
                return new {verified=doc.Saved,name=doc.Name};
            }
            bool pdf=kind=="pdf";
            if(!pdf&&kind!="copy"&&kind!="formatCopy")throw new InvalidOperationException("交付方式无效");
            string extension=pdf?".pdf":".docx";
            string path=null;
#if WORD_PROBE
            path=args.Str("destination");
#endif
            if(String.IsNullOrEmpty(path)){
                using(var dialog=new SaveFileDialog{Filter=pdf?"PDF|*.pdf":"Word|*.docx",
                    FileName=Path.GetFileNameWithoutExtension(doc.Name)+(pdf?"":"（编辑副本）")+extension,AddExtension=true,RestoreDirectory=true}){
                    if(dialog.ShowDialog()!=DialogResult.OK)throw new InvalidOperationException("用户取消了另存，未创建文件。");
                    path=dialog.FileName;
                }
            }
            if(!String.Equals(Path.GetExtension(path),extension,StringComparison.OrdinalIgnoreCase)||File.Exists(path))
                throw new InvalidOperationException("请指定新的文件名，不会覆盖已有文件。");
            Check();
            var temp=Path.Combine(Path.GetTempPath(),"YCore-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temp);
            string source=Path.Combine(temp,"source.xml"),result=Path.Combine(temp,"result"+extension);
            Word.Document copy=null;
            object changes=null;
            try{
                if(pdf)doc.ExportAsFixedFormat(result,Word.WdExportFormat.wdExportFormatPDF,OpenAfterExport:false);
                else{
                    if(doc.HasVBProject)throw new InvalidOperationException("当前文档包含宏，不能无损转存为 DOCX。");
                    if(kind=="formatCopy"&&(plan==null||plan.Selection!=null||plan.Id!=args.Str("plan")||plan.Stamp!=FormatStamp()))
                        throw new InvalidOperationException("排版计划已失效，请重新检查。");
                    File.WriteAllText(source,doc.WordOpenXML,new UTF8Encoding(false));
                    copy=doc.Application.Documents.Open(source,AddToRecentFiles:false,Visible:false,ConfirmConversions:false);
                    if(copy==doc||copy.Content.Text!=doc.Content.Text||copy.OMaths.Count!=doc.OMaths.Count||
                        copy.Sections.Count!=doc.Sections.Count||copy.Tables.Count!=doc.Tables.Count||copy.Fields.Count!=doc.Fields.Count||
                        copy.InlineShapes.Count!=doc.InlineShapes.Count||copy.Shapes.Count!=doc.Shapes.Count||copy.Comments.Count!=doc.Comments.Count||
                        copy.Revisions.Count!=doc.Revisions.Count||copy.Footnotes.Count!=doc.Footnotes.Count||copy.Endnotes.Count!=doc.Endnotes.Count)
                        throw new InvalidOperationException("副本内容与原文不符，已停止交付。");
                    if(kind=="formatCopy"){
                        var local=new WordEngine(copy.Windows[1]);
                        copy.TrackRevisions=false;
                        var rules=new Map(plan.Rules);
                        if(plan.Assignment!=null)rules["assignment"]=plan.Assignment;
                        local.Audit(rules);
                        changes=local.ApplyFormat(new Map{{"plan",local.plan.Id},{"track",false}});
                        if(copy.Content.Text!=doc.Content.Text)throw new InvalidOperationException("排版后文字有变化，未交付副本。");
                        plan=null;
                    }
                    copy.SaveAs2(result,Word.WdSaveFormat.wdFormatXMLDocument,AddToRecentFiles:false);
                    ((Word._Document)copy).Close(Word.WdSaveOptions.wdDoNotSaveChanges);copy=null;
                    using(var archive=ZipFile.OpenRead(result))
                        if(archive.GetEntry("word/document.xml")==null)throw new InvalidOperationException("副本不完整。");
                }
                File.Copy(result,path,false);
                return new {verified=new FileInfo(path).Length>0,name=Path.GetFileName(path),changes};
            } finally {
                try{if(copy!=null&&copy!=doc)((Word._Document)copy).Close(Word.WdSaveOptions.wdDoNotSaveChanges);}
                finally{File.Delete(source);File.Delete(result);if(Directory.GetFileSystemEntries(temp).Length==0)Directory.Delete(temp);}
            }
        }
    }
}
