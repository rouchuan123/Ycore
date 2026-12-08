"""Read uploaded formatting requirements as data without launching Office."""
import base64
import binascii
import io
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

from .errors import WordError

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
MAX_UPLOAD = 4 * 1024 * 1024
MAX_XML = 8 * 1024 * 1024
MAX_TEXT = 60000


def paragraph_text(paragraph):
    return "".join(node.text or "" if node.tag == W + "t" else " "
                   for node in paragraph.iter() if node.tag in {W + "t", W + "tab", W + "br"}).strip()


def extract_requirements(kind, encoded):
    try:
        raw = base64.b64decode(encoded, validate=True)
        if not 0 < len(raw) <= MAX_UPLOAD:
            raise ValueError("size")
        if kind == "docx":
            with ZipFile(io.BytesIO(raw)) as archive:
                parts = ["word/document.xml"] + [
                    name for name in archive.namelist()
                    if name.startswith(("word/header", "word/footer")) and name.endswith(".xml")
                ]
                total = sum(archive.getinfo(name).file_size for name in parts)
                if total > MAX_XML or len(parts) > 100:
                    raise ValueError("size")
                paragraphs = []
                for name in parts:
                    raw_xml = archive.read(name).decode("utf-8-sig")
                    if "<!DOCTYPE" in raw_xml.upper() or "<!ENTITY" in raw_xml.upper():
                        raise ValueError("xml")
                    root = ET.fromstring(raw_xml)
                    paragraphs.extend(filter(None, map(paragraph_text, root.iter(W + "p"))))
            text = "\n".join(paragraphs)
        else:
            text = raw.decode("utf-8-sig").strip()
        if not text.strip() or "\x00" in text or len(text) > MAX_TEXT:
            raise ValueError("text")
        return {"ok": True, "text": text}
    except (ValueError, KeyError, RuntimeError, binascii.Error, BadZipFile, ET.ParseError) as error:
        raise WordError("INVALID_REQUIREMENTS", "无法读取排版要求。请提供含可提取文字且不超过 6 万字的 DOCX 或 UTF-8 文本。") from error
