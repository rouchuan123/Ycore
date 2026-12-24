using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Xml;
using System.Xml.Linq;
namespace YCore {
    static class Attachment {
        internal static object Extract(string name,string encoded,string prompt,bool stylesOnly=false){
            if(encoded.Length>5592408)throw new InvalidOperationException("附件过大");
            var bytes=Convert.FromBase64String(encoded);
            var ext=Path.GetExtension(name).ToLowerInvariant();
            string text;
            if(ext==".docx"){
                using(var zip=new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read)){
                    var main=zip.GetEntry("word/document.xml");
                    if(main==null||main.Length>16000000)throw new InvalidOperationException("文档缺少正文或解压后过大");
                    using(var xml=XmlReader.Create(main.Open(),new XmlReaderSettings{XmlResolver=null,DtdProcessing=DtdProcessing.Prohibit,MaxCharactersInDocument=16000000})){
                        var root=XDocument.Load(xml);
                        var ns=root.Root.Name.Namespace;
                        if(stylesOnly||System.Text.RegularExpressions.Regex.IsMatch(prompt,@"模板|样式提取|提取.{0,12}格式|只用格式|参照.{0,20}排版|套用.{0,12}格式")){
                            var skipped=new System.Collections.Generic.HashSet<string>();
                            var rules=TemplateReader.Extract(zip,root,skipped);
                            var unverified=skipped.OrderBy(x=>x).ToArray();
                            if(rules.Count==0)throw new InvalidOperationException("附件未找到可用的排版样式");
                            if(stylesOnly||System.Text.RegularExpressions.Regex.IsMatch(prompt,@"只提取|只用格式|仅提取|不读取正文|不发送正文|不要正文|仅使用格式"))
                                return new {name,rules,unverified,source="仅提取样式，未附带正文。采用首节和各类最长段中最长文本片段，未解析主题字体等隐式属性。"};
                            text=String.Join("\n",root.Descendants(ns+"p").Select(p=>String.Concat(p.Descendants(ns+"t").Select(t=>t.Value))));
                            if(text.Length>60000)throw new InvalidOperationException("附件过长，若只需模板请在消息中注明“只提取格式模板”");
                            return new {name,text,rules,unverified,source="样式来自首节和各类最长段中的最长文本片段，未解析主题字体等隐式属性。"};
                        }
                        text=String.Join("\n",root.Descendants(ns+"p").Select(p=>String.Concat(p.Descendants(ns+"t").Select(t=>t.Value))));
                    }
                }
            }else if(ext==".txt"||ext==".md")text=new UTF8Encoding(false,true).GetString(bytes);
            else throw new InvalidOperationException("附件格式无效");
            if(text.Length>60000)throw new InvalidOperationException("请将附件拆分为六万字以内的片段");
            return new {name,text};
        }
    }
}
