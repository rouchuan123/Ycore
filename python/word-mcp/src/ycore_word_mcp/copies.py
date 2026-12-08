"""Private working copies for the local workbench."""
from pathlib import Path

from .errors import WordError


class CopyTools:
    def open_working_copy(self, document_id, workspace):
        source = self.document(document_id)
        directory = Path(workspace)
        if not directory.is_absolute() or not directory.is_dir():
            raise WordError("INVALID_PATH", "工作目录不可用。")
        if bool(source.HasVBProject):
            raise WordError("UNSUPPORTED_FORMAT", "含宏文档无法完整交付为 DOCX。")
        selection = None
        try:
            active = source.Application.Selection
            if self.identity(active.Document) == self.identity(source):
                selection = int(active.Start), int(active.End)
        except Exception:
            pass
        snapshot = directory / "snapshot.xml"
        doc = None
        copy_id = "copy_" + directory.name
        if copy_id in self.working_copies or snapshot.exists():
            raise WordError("OUTPUT_EXISTS", "本轮工作副本已存在。")
        try:
            with self.layout_lock():
                # Full-document Flat OPC includes live changes, styles, sections,
                # relationships and embedded parts without saving the source.
                xml = source.WordOpenXML
                if not isinstance(xml, str) or "xmlPackage" not in xml:
                    raise WordError("COPY_UNAVAILABLE", "Office 未提供完整的实时文档快照。")
                snapshot.write_text(xml, encoding="utf-8")
                doc = source.Application.Documents.Open(str(snapshot), AddToRecentFiles=False, Visible=False)
                if self.identity(doc) == self.identity(source):
                    doc = None
                    raise WordError("COPY_UNAVAILABLE", "Office 未创建独立的文档副本。")
                if (str(doc.Content.Text) != str(source.Content.Text)
                    or any(getattr(doc, name).Count != getattr(source, name).Count
                           for name in ("Sections", "Tables", "InlineShapes", "Shapes", "Footnotes", "Endnotes", "Comments", "Revisions"))):
                    raise WordError("COPY_UNAVAILABLE", "副本与原文档的内容或对象数量不一致。")
            self.working_copies[copy_id] = (doc, directory, selection)
            return {"ok": True, "document_id": copy_id}
        except Exception:
            if doc is not None:
                doc.Close(0)
            snapshot.unlink(missing_ok=True)
            raise

    def finish_working_copy(self, document_id, publish=False):
        entry = self.working_copies.get(document_id)
        if entry is None:
            raise WordError("DOCUMENT_NOT_FOUND", "本轮工作副本已关闭。")
        doc, directory, _ = entry
        try:
            if publish:
                from zipfile import ZipFile
                target = directory / "result.docx"
                if target.exists():
                    raise WordError("OUTPUT_EXISTS", "本轮交付文件已存在。")
                doc.SaveAs2(str(target), 16)
                with ZipFile(target) as archive:
                    if "word/document.xml" not in archive.namelist():
                        raise WordError("COPY_UNAVAILABLE", "Office 未生成有效的 DOCX。")
        finally:
            doc.Close(0)
            self.working_copies.pop(document_id, None)
            (directory / "snapshot.xml").unlink(missing_ok=True)
        return {"ok": True}
