using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Word=Microsoft.Office.Interop.Word;

namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class WordEngine {
        static readonly string[] Highlights={"none","black","blue","cyan","green","magenta","red","yellow","white","darkBlue","darkCyan","darkGreen","darkMagenta","darkRed","darkYellow","darkGray","lightGray"};
        static readonly Dictionary<string,Word.WdUnderline> Underlines=new Dictionary<string,Word.WdUnderline>{
            {"none",Word.WdUnderline.wdUnderlineNone},{"single",Word.WdUnderline.wdUnderlineSingle},
            {"double",Word.WdUnderline.wdUnderlineDouble},{"words",Word.WdUnderline.wdUnderlineWords},
            {"dotted",Word.WdUnderline.wdUnderlineDotted},{"dash",Word.WdUnderline.wdUnderlineDash},
            {"thick",Word.WdUnderline.wdUnderlineThick},{"wave",Word.WdUnderline.wdUnderlineWavy}
        };
        static int SwapRgb(int rgb){return (rgb&255)<<16 | (rgb&65280) | ((rgb>>16)&255);}
        static Word.WdColor ParseInk(string value){
            if(value=="auto")return Word.WdColor.wdColorAutomatic;
            int rgb;
            if(value==null||value.Length!=7||value[0]!='#'||!Int32.TryParse(value.Substring(1),NumberStyles.AllowHexSpecifier,CultureInfo.InvariantCulture,out rgb))
                throw new InvalidOperationException("字体颜色请用 #RRGGBB 或 auto，纯黑色为 #000000。");
            return (Word.WdColor)SwapRgb(rgb);
        }
        static bool ValidateFont(string key,object value){
            string v=value as string;
            switch(key){
                case "color":ParseInk(v);return true;
                case "italic":if(value is bool)return true;break;
                case "underline":if(v!=null&&Underlines.ContainsKey(v))return true;break;
                case "strike":if(new[]{"none","single","double"}.Contains(v))return true;break;
                case "script":if(new[]{"normal","super","sub"}.Contains(v))return true;break;
                case "highlight":if(Highlights.Contains(v))return true;break;
                default:return false;
            }
            throw new InvalidOperationException("字体属性值不支持："+key);
        }
        static void CharacterFormat(Word.Range r,Word.Font f,string key,object value,Action<object,object,Action> set){
            string v=value as string;
            switch(key){
                case "color":
                    var color=ParseInk(v);
                    set((int)f.Color,(int)color,()=>f.Color=color);break;
                case "italic":
                    int italic=(bool)value?-1:0;
                    set(f.Italic,italic,()=>f.Italic=italic);break;
                case "underline":
                    var line=Underlines[v];
                    set((int)f.Underline,(int)line,()=>f.Underline=line);break;
                case "highlight":
                    int mark=Array.IndexOf(Highlights,v);
                    set((int)r.HighlightColorIndex,mark,()=>r.HighlightColorIndex=(Word.WdColorIndex)mark);break;
                case "strike":
                    set(f.StrikeThrough,v=="single"?-1:0,()=>f.StrikeThrough=v=="single"?-1:0);
                    set(f.DoubleStrikeThrough,v=="double"?-1:0,()=>f.DoubleStrikeThrough=v=="double"?-1:0);
                    break;
                case "script":
                    set(f.Superscript,v=="super"?-1:0,()=>f.Superscript=v=="super"?-1:0);
                    set(f.Subscript,v=="sub"?-1:0,()=>f.Subscript=v=="sub"?-1:0);
                    break;
            }
        }
        static void SampleFont(Word.Range r,Map style){
            var f=r.Font;
            int color=(int)f.Color,mark=(int)r.HighlightColorIndex;
            if(color==(int)Word.WdColor.wdColorAutomatic)style["color"]="auto";
            else if(color>=0&&color<=0xffffff&&color!=9999999)style["color"]="#"+SwapRgb(color).ToString("X6");
            if(f.Italic==0||f.Italic==-1)style["italic"]=f.Italic==-1;
            var u=f.Underline;
            if(Underlines.ContainsValue(u))style["underline"]=Underlines.First(x=>x.Value==u).Key;
            if(mark>=0&&mark<Highlights.Length)style["highlight"]=Highlights[mark];
            int single=f.StrikeThrough,both=f.DoubleStrikeThrough,up=f.Superscript,down=f.Subscript;
            if(single!=9999999&&both!=9999999)style["strike"]=single==-1?"single":both==-1?"double":"none";
            if(up!=9999999&&down!=9999999)style["script"]=up==-1?"super":down==-1?"sub":"normal";
        }
    }
}
