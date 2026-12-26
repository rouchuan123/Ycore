using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace YCore {
    // A bounded parser for linear math and a subset of TeX. Unknown commands
    // must fail before preview, never silently become literal identifiers.
    internal sealed class EquationMarkup {
        static readonly XNamespace m="http://schemas.openxmlformats.org/officeDocument/2006/math";
        static readonly XNamespace w="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        static readonly XNamespace pkg="http://schemas.microsoft.com/office/2006/xmlPackage";
        static readonly Dictionary<string,string> Commands=new Dictionary<string,string>{
            {"alpha","α"},{"beta","β"},{"gamma","γ"},{"delta","δ"},{"Delta","Δ"},{"sigma","σ"},{"Sigma","Σ"},
            {"lambda","λ"},{"rho","ρ"},{"theta","θ"},{"Theta","Θ"},{"pi","π"},{"mu","μ"},{"epsilon","ε"},
            {"sum","∑"},{"int","∫"},{"prod","∏"},{"sqrt","√"},{"frac","frac"},{"dfrac","frac"},{"hat","hat"},
            {"widehat","hat"},{"bar","overline"},{"overline","overline"},{"vec","vec"},{"in","∈"},{"times","×"},
            {"ast","∗"},{"cdot","⋅"},{"ldots","…"},{"cdots","⋯"},{"langle","⟨"},{"rangle","⟩"},{"pm","±"},{"infty","∞"},
            {"phi","φ"},{"varphi","ϕ"},{"varepsilon","ϵ"},{"tau","τ"},{"eta","η"},{"nu","ν"},{"omega","ω"},
            {"xi","ξ"},{"zeta","ζ"},{"kappa","κ"},{"psi","ψ"},{"chi","χ"},{"Omega","Ω"},{"Phi","Φ"},
            {"sim","∼"},{"approx","≈"},{"leq","≤"},{"geq","≥"},{"to","→"},{"partial","∂"},{"nabla","∇"},
            {"tfrac","frac"},{"mathit","mathit"},{"mathbf","mathbf"},
            {"Gamma","Γ"},{"Lambda","Λ"},{"Psi","Ψ"},{"Pi","Π"},{"Xi","Ξ"},{"upsilon","υ"},{"vartheta","ϑ"},
            {"forall","∀"},{"exists","∃"},{"notin","∉"},{"subseteq","⊆"},{"subset","⊂"},{"emptyset","∅"},
            {"cup","∪"},{"cap","∩"},{"land","∧"},{"lor","∨"},{"neg","¬"},{"equiv","≡"},{"propto","∝"},
            {"rightarrow","→"},{"Rightarrow","⇒"},{"leftarrow","←"},{"leftrightarrow","↔"},{"mapsto","↦"},
            {"ne","≠"},{"ll","≪"},{"gg","≫"},{"div","÷"},{"mp","∓"},{"circ","∘"},{"otimes","⊗"},
            {"tan","tan"},{"lim","lim"},{"det","det"},{"dots","…"},{"max","max"},{"min","min"},{"mathrm","mathrm"},{"operatorname","mathrm"},
            {"le","≤"},{"ge","≥"},{"neq","≠"},{"ln","ln"},{"sin","sin"},{"cos","cos"},{"log","log"},{"exp","exp"}
        };
        readonly List<string> tokens=new List<string>();
        int pos,depth;
        string Peek {get{return pos<tokens.Count?tokens[pos]:"";}}
        string Take(){if(Peek=="")throw new FormatException();return tokens[pos++];}
        void Need(string s){if(Take()!=s)throw new FormatException();}
        static XElement E(string name,params object[] children){return new XElement(m+name,children);}
        static XElement Val(string name,string v){return E(name,new XAttribute(m+"val",v));}
        static XElement Run(string v){
            bool upright=v.Length>1&&v.All(Char.IsLetter);
            return E("r",upright?E("rPr",Val("sty","p")):null,E("t",v));
        }
        static XElement Delimited(string open,string close,object content){
            return E("d",E("dPr",Val("begChr",open),Val("endChr",close)),E("e",content));
        }
        static object Inside(XElement n){
            if(n.Name==m+"d"&&(string)n.Element(m+"dPr").Element(m+"begChr").Attribute(m+"val")=="(")
                return n.Element(m+"e").Elements().ToArray();
            return n;
        }
        static readonly Dictionary<string,string> Brackets=new Dictionary<string,string>{
            {"(",")"},{"[","]"},{"{","}"},{"⟨","⟩"},{"⦃","⦄"}
        };
        EquationMarkup(string input){
            string s=input.Trim();
            if(s.StartsWith("$$")&&s.EndsWith("$$")&&s.Length>4)s=s.Substring(2,s.Length-4);
            else if(s.StartsWith("$")&&s.EndsWith("$")&&s.Length>2)s=s.Substring(1,s.Length-2);
            else if((s.StartsWith(@"\(")&&s.EndsWith(@"\)"))||(s.StartsWith(@"\[")&&s.EndsWith(@"\]")))s=s.Substring(2,s.Length-4);
            s=Regex.Replace(s,@"\\(?:left|right)(?![A-Za-z])","").Replace(@"\{","⦃").Replace(@"\}","⦄")
                .Replace(@"\mathbb{R}","ℝ").Replace(@"\mathcal{L}","ℒ").Replace(@"\mathcal{N}","𝒩").Replace(@"\,"," ").Replace(@"\!"," ");
            if(s.IndexOfAny(new[]{'\uE000','\uE001','\uE002'})>=0)throw new FormatException();
            s=Regex.Replace(s,@"\\(begin|end)\{(matrix|pmatrix|bmatrix|vmatrix|cases)\}",x=>
                (x.Groups[1].Value=="begin"?"\uE000":"\uE001")+x.Groups[2].Value).Replace(@"\\","\uE002");
            foreach(Match match in Regex.Matches(s,@"[\uE000\uE001](?:matrix|pmatrix|bmatrix|vmatrix|cases)|\\[A-Za-z]+|hat(?=\()|overline(?=\()|Attention|softmax|ln(?=\()|[0-9]+(?:\.[0-9]+)?|[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\s]")){
                string v=match.Value;
                if(v[0]=='\\'&&!Commands.TryGetValue(v.Substring(1),out v))throw new FormatException();
                if(v=="$"||v=="#"||v=="%")throw new FormatException();
                tokens.Add(v);
            }
            if(tokens.Count>1024)throw new FormatException();
        }
        List<XElement> Sequence(bool term=false){
            var nodes=new List<XElement>();
            while(Peek!=""&&!Brackets.ContainsValue(Peek)&&Peek!="&"&&Peek!="\uE002"&&Peek[0]!='\uE001'){
                if(term&&nodes.Count>0&&new[]{"+","-","−","=",";",",","±"}.Contains(Peek))break;
                bool call=nodes.Count>0&&Peek=="("&&
                    (nodes.Last().Name!=m+"r"||Char.IsLetter(nodes.Last().Value.Last()));
                var node=Atom(call,true);
                while(Peek=="/"){
                    Take();
                    node=E("f",E("num",Inside(node)),E("den",Inside(Atom(false,true))));
                }
                nodes.Add(node);
            }
            if(nodes.Count==0)throw new FormatException();
            return nodes;
        }
        object Argument(){
            if(Peek=="("||Peek=="{"){
                string close=Brackets[Take()];
                var content=Sequence();
                Need(close);
                return content;
            }
            return Atom(false,false);
        }
        void Scripts(out object sub,out object sup){
            sub=null;sup=null;
            while(Peek=="_"||Peek=="^"){
                if(Take()=="_"){if(sub!=null)throw new FormatException();sub=Argument();}
                else{if(sup!=null)throw new FormatException();sup=Argument();}
            }
        }
        XElement Matrix(string kind){
            var rows=new List<XElement>();
            int width=0;
            while(true){
                var cells=new List<XElement>();
                do{
                    if(cells.Count>0)Need("&");
                    cells.Add(E("e",Sequence()));
                }while(Peek=="&");
                if(width==0)width=cells.Count;
                if(width!=cells.Count||width>32||rows.Count>=64)throw new FormatException();
                rows.Add(E("mr",cells));
                if(Peek!="\uE002")break;
                Take();
            }
            Need("\uE001"+kind);
            var matrix=E("m",rows);
            if(kind=="matrix")return matrix;
            if(kind=="cases")return Delimited("{","",matrix);
            if(kind=="vmatrix")return Delimited("|","|",matrix);
            return kind=="pmatrix"?Delimited("(",")",matrix):Delimited("[","]",matrix);
        }
        XElement Atom(bool call,bool scripts){
            if(++depth>48)throw new FormatException();
            string token=Take();
            XElement node;
            object sub,sup;
            if(token[0]=='\uE000')node=Matrix(token.Substring(1));
            else if(token=="&"||token=="\uE002"||token[0]=='\uE001')throw new FormatException();
            else if(Brackets.ContainsKey(token)){
                var close=Brackets[token];
                var content=Sequence();
                Need(close);
                if(!call&&(token=="["||token=="(")&&content.Any(x=>x.Name==m+"r"&&x.Value==";")){
                    var rows=new List<XElement>();
                    var cell=new List<XElement>();
                    foreach(var part in content.Concat(new[]{Run(";")})){
                        if(part.Name==m+"r"&&part.Value==";"){
                            if(cell.Count==0||rows.Count>=64)throw new FormatException();
                            rows.Add(E("mr",E("e",cell)));cell.Clear();
                        }else cell.Add(part);
                    }
                    content=new List<XElement>{E("m",rows)};
                }
                node=Delimited(token=="⦃"?"{":token,close=="⦄"?"}":close,content);
            }else if(token=="mathrm"||token=="mathbf"||token=="mathit"){
                Need("{");
                var name=new System.Text.StringBuilder();
                while(Peek!="}"){
                    var part=Take();
                    if(!part.All(Char.IsLetterOrDigit))throw new FormatException();
                    name.Append(part);
                }
                Need("}");
                if(name.Length==0)throw new FormatException();
                node=E("r",E("rPr",Val("sty",token=="mathbf"?"b":token=="mathit"?"i":"p")),E("t",name.ToString()));
            }else if(token=="frac")node=E("f",E("num",Argument()),E("den",Argument()));
            else if(token=="√"){
                object degree=null;
                if(Peek=="["){Take();degree=Sequence();Need("]");}
                node=E("rad",E("radPr",Val("degHide",degree==null?"1":"0")),E("deg",degree),E("e",Argument()));
            }
            else if(token=="hat"||token=="vec")node=E("acc",E("accPr",Val("chr",token=="hat"?"\u0302":"\u20d7")),E("e",Argument()));
            else if(token=="overline")node=E("bar",E("barPr",Val("pos","top")),E("e",Argument()));
            else if(token=="∑"||token=="∫"||token=="∏"){
                Scripts(out sub,out sup);
                var operand=Sequence(true);
                node=E("nary",E("naryPr",Val("chr",token),Val("limLoc",token=="∫"?"subSup":"undOvr"),
                    Val("subHide",sub==null?"1":"0"),Val("supHide",sup==null?"1":"0")),E("sub",sub),E("sup",sup),E("e",operand));
            }else{
                if(token=="_"||token=="^"||token=="/"||Brackets.ContainsValue(token))throw new FormatException();
                node=Run(token);
            }
            if(scripts){
                Scripts(out sub,out sup);
                if(sub!=null||sup!=null)node=E(sub==null?"sSup":sup==null?"sSub":"sSubSup",E("e",node),
                    sub==null?null:E("sub",sub),sup==null?null:E("sup",sup));
            }
            depth--;
            return node;
        }
        internal static XElement Parse(string text){
            var parser=new EquationMarkup(text);
            var result=E("oMath",parser.Sequence());
            if(parser.Peek!="")throw new FormatException();
            return result;
        }
        internal static string Package(IEnumerable<XElement> maths){
            return new XElement(pkg+"package",new XAttribute(XNamespace.Xmlns+"pkg",pkg),
                new XElement(pkg+"part",new XAttribute(pkg+"name","/_rels/.rels"),
                    new XAttribute(pkg+"contentType","application/vnd.openxmlformats-package.relationships+xml"),
                    new XElement(pkg+"xmlData",XElement.Parse("<Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'><Relationship Id='rId1' Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument' Target='word/document.xml'/></Relationships>"))),
                new XElement(pkg+"part",new XAttribute(pkg+"name","/word/document.xml"),
                    new XAttribute(pkg+"contentType","application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"),
                    new XElement(pkg+"xmlData",new XElement(w+"document",new XAttribute(XNamespace.Xmlns+"w",w),new XAttribute(XNamespace.Xmlns+"m",m),
                        new XElement(w+"body",maths.Select(math=>new XElement(w+"p",math,new XElement(w+"r",new XElement(w+"t","."))))))))).ToString(SaveOptions.DisableFormatting);
        }
        // Word coalesces text runs and rewrites control properties. Compare the math tree,
        // operand text, accents, delimiters and operators, not volatile Word run metadata.
        internal static string Signature(XElement node){
            if(node.Name.Namespace!=m||node.Name.LocalName.EndsWith("Pr"))return "";
            if(node.Name==m+"t")return node.Value.Replace('−','-').Replace('∗','*');
            var contents=String.Concat(node.Elements().Select(Signature));
            string name=node.Name.LocalName;
            if(name=="r"){
                var script=(string)node.Elements(m+"rPr").Elements(m+"scr").Attributes(m+"val").FirstOrDefault();
                // Word may fold an adjacent operator into the same styled run (e.g. ∼N).
                if(script=="script")return contents.Replace("N","𝒩").Replace("L","ℒ");
                if(script=="double-struck")return contents.Replace("R","ℝ");
                return contents;
            }
            if(name=="d"||name=="acc"||name=="nary"){
                var props=node.Element(m+(name+"Pr"));
                foreach(string key in name=="d"?new[]{"begChr","endChr"}:new[]{"chr"}){
                    string value=props==null?null:(string)props.Elements(m+key).Attributes(m+"val").FirstOrDefault();
                    name+=value??(key=="begChr"?"(":key=="endChr"?")":node.Name==m+"acc"?"\u0302":"∑");
                }
            }
            return "<"+name+">"+contents+"</"+name+">";
        }
        internal static bool Matches(XElement expected,string xml){
            var actual=XDocument.Parse(xml).Descendants(m+"oMath").SingleOrDefault();
            return actual!=null&&Signature(expected)==Signature(actual);
        }
    }
}
