using System;
using System.Collections.Generic;
using System.Linq;
using System.IO.Compression;
using System.Xml;
using System.Xml.Linq;
using System.Text.RegularExpressions;
using System.Globalization;

namespace YCore {
    using Map=Dictionary<string,object>;
    // Read only the WordprocessingML parts, without opening the document in Word.
    internal static class TemplateReader {
        static readonly XNamespace w="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        static string Attr(XElement e,string name="val"){
            return e==null?null:(string)e.Attribute(w+name);
        }
        static void Number(Map output,string key,string input,double factor,double min,double max){
            int value;
            if(!Int32.TryParse(input,NumberStyles.Integer,CultureInfo.InvariantCulture,out value))return;
            var n=Math.Round(value*factor,2);
            if(n>=min&&n<=max)output[key]=n;
            else output.Remove(key);
        }
        static readonly Dictionary<string,string> ExtraProperties=new Dictionary<string,string>{
            {"w","字符缩放"},{"position","字符位置"},{"em","着重号"},{"shadow","文字阴影"},{"outline","文字轮廓"},
            {"emboss","浮雕"},{"imprint","阴文"},{"smallCaps","小型大写字母"},{"caps","全部大写字母"},
            {"vanish","隐藏文字"},{"shd","底纹"},{"kern","字距调整"},{"pBdr","段落边框"},
            {"keepNext","与下段同页"},{"keepLines","段中不分页"},{"widowControl","孤行控制"},{"snapToGrid","网格对齐"}
        };
        static void ReadStyle(Map rule,XElement p,XElement r,HashSet<string> skipped){
            foreach(var props in new[]{p,r}){
                if(props==null)continue;
                foreach(var node in props.Elements()){
                    string label;
                    if(ExtraProperties.TryGetValue(node.Name.LocalName,out label))skipped.Add(label);
                }
            }
            if(p!=null){
                var spacing=p.Element(w+"spacing");
                var align=Attr(p.Element(w+"jc"));
                if(align=="both")align="justify";
                if(new[]{"left","right","center","justify"}.Contains(align))rule["align"]=align;
                Number(rule,"before",Attr(spacing,"before"),.05,0,200);
                Number(rule,"after",Attr(spacing,"after"),.05,0,200);
                Number(rule,"indentChars",Attr(p.Element(w+"ind"),"firstLineChars"),.01,0,20);
                var line=Attr(spacing,"line");
                if(line!=null){
                    rule.Remove("line");rule.Remove("linePt");
                    string kind=Attr(spacing,"lineRule");
                    if(kind=="exact"){
                        Number(rule,"linePt",line,.05,1,200);
                        if(rule.ContainsKey("linePt"))rule["line"]="exact";
                    }else if(kind=="auto"||kind==null){
                        if(line=="240"||line=="360"||line=="480")rule["line"]=line=="240"?"single":line=="360"?"1.5":"double";
                    }
                }
                var page=p.Element(w+"pageBreakBefore");
                if(page!=null)rule["pageBreak"]=!new[]{"0","false","off"}.Contains(Attr(page));
            }
            if(r==null)return;
            var fonts=r.Element(w+"rFonts");
            foreach(string kind in new[]{"eastAsia","ascii"}){
                var name=Attr(fonts,kind);
                if(!String.IsNullOrWhiteSpace(name)&&name.Length<=64&&!name.Any(char.IsControl))rule[kind=="ascii"?"latin":"east"]=name;
            }
            Number(rule,"size",Attr(r.Element(w+"sz")),.5,1,200);
            Number(rule,"spacing",Attr(r.Element(w+"spacing")),.05,0,200);
            var ink=Attr(r.Element(w+"color"));
            if(ink=="auto")rule["color"]="auto";
            else if(ink!=null&&Regex.IsMatch(ink,"^[A-Fa-f0-9]{6}$"))rule["color"]="#"+ink.ToUpperInvariant();
            Func<XElement,bool> on=x=>x!=null&&!new[]{"0","false","off"}.Contains(Attr(x));
            if(r.Element(w+"i")!=null)rule["italic"]=on(r.Element(w+"i"));
            var underline=Attr(r.Element(w+"u"));
            if(new[]{"none","single","double","words","dotted","dash","thick","wave"}.Contains(underline))rule["underline"]=underline;
            else if(underline!=null){rule.Remove("underline");skipped.Add("不支持的下划线样式");}
            if(Attr(r.Element(w+"u"),"color")!=null)skipped.Add("下划线颜色");
            if(Attr(r.Element(w+"color"),"themeColor")!=null)skipped.Add("主题色映射（仅使用静态色值）");
            var mark=Attr(r.Element(w+"highlight"));
            if(new[]{"none","black","blue","cyan","green","magenta","red","yellow","white","darkBlue","darkCyan","darkGreen","darkMagenta","darkRed","darkYellow","darkGray","lightGray"}.Contains(mark))rule["highlight"]=mark;
            var strike=r.Element(w+"strike");var both=r.Element(w+"dstrike");
            if(strike!=null||both!=null)rule["strike"]=on(both)?"double":on(strike)?"single":"none";
            var script=Attr(r.Element(w+"vertAlign"));
            if(script!=null)rule["script"]=script=="superscript"?"super":script=="subscript"?"sub":"normal";
            var bold=r.Element(w+"b");
            if(bold!=null)rule["bold"]=!new[]{"0","false","off"}.Contains(Attr(bold));
        }
        internal static Map Extract(ZipArchive zip,XDocument main,HashSet<string> skipped){
            var rules=new Map();
            XElement styles=null;
            var entry=zip.GetEntry("word/styles.xml");
            if(entry!=null&&entry.Length<=4000000){
                using(var stream=entry.Open())
                using(var reader=XmlReader.Create(stream,new XmlReaderSettings{DtdProcessing=DtdProcessing.Prohibit,XmlResolver=null,MaxCharactersInDocument=4000000}))
                    styles=XDocument.Load(reader).Root;
            }
            var byId=new Dictionary<string,XElement>();
            string normal=null;
            if(styles!=null)foreach(var s in styles.Elements(w+"style")){
                var id=Attr(s,"styleId");
                if(id==null||Attr(s,"type")!="paragraph")continue;
                byId[id]=s;
                if(Attr(s,"default")=="1")normal=id;
            }
            var sizes=new Dictionary<string,int>();
            var body=main.Root.Element(w+"body");
            if(body==null)return rules;
            foreach(var para in body.Elements(w+"p")){
                var props=para.Element(w+"pPr");
                string id=Attr(props==null?null:props.Element(w+"pStyle"))??normal;
                var chain=new Stack<XElement>();
                XElement style;
                while(id!=null&&chain.Count<12&&byId.TryGetValue(id,out style)&&!chain.Contains(style)){
                    chain.Push(style);
                    id=Attr(style.Element(w+"basedOn"));
                }
                string key="body";
                var rule=new Map();
                if(styles!=null){
                    var defaults=styles.Element(w+"docDefaults");
                    if(defaults!=null)ReadStyle(rule,defaults.Descendants(w+"pPr").FirstOrDefault(),defaults.Descendants(w+"rPr").FirstOrDefault(),skipped);
                }
                foreach(var ancestor in chain){
                    var name=Attr(ancestor.Element(w+"name"))??"";
                    var match=Regex.Match(name,@"^(?:heading|标题)\s*([123])$",RegexOptions.IgnoreCase);
                    if(match.Success)key="heading"+match.Groups[1].Value;
                    if(name=="题注"||name.Equals("Caption",StringComparison.OrdinalIgnoreCase))key="caption";
                    ReadStyle(rule,ancestor.Element(w+"pPr"),ancestor.Element(w+"rPr"),skipped);
                }
                var runs=para.Elements(w+"r").Select(run=>new {run,len=run.Elements(w+"t").Sum(t=>t.Value.Length)}).ToList();
                int length=runs.Sum(x=>x.len);
                if(length==0)continue;
                var level=Attr(props==null?null:props.Element(w+"outlineLvl"));
                if(level=="0"||level=="1"||level=="2")key="heading"+(Int32.Parse(level)+1);
                if(key=="body"){
                    key=WordEngine.TemplateCategory(String.Concat(runs.SelectMany(x=>x.run.Elements(w+"t")).Select(t=>t.Value)));
                    if(key=="table"||key=="blank"||key=="skip")continue;
                }
                if(sizes.ContainsKey(key)&&sizes[key]>=length)continue;
                var longest=runs.OrderByDescending(x=>x.len).First().run;
                ReadStyle(rule,props,longest.Element(w+"rPr"),skipped);
                if(rule.Count>0){rules[key]=rule;sizes[key]=length;}
            }
            var section=body.Descendants(w+"sectPr").FirstOrDefault();
            if(section!=null){
                var page=new Map();
                foreach(string side in new[]{"top","bottom","left","right","header","footer","gutter"})
                    Number(page,side,Attr(section.Element(w+"pgMar"),side),25.4/1440,0,150);
                Number(page,"width",Attr(section.Element(w+"pgSz"),"w"),25.4/1440,50,558);
                Number(page,"height",Attr(section.Element(w+"pgSz"),"h"),25.4/1440,50,558);
                if(page.Count>0)rules["page"]=page;
            }
            return rules;
        }
    }
}
