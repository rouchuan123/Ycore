using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

namespace YCore {
    using Map = Dictionary<string,object>;
    static class Wire {
        static JavaScriptSerializer Codec(){return new JavaScriptSerializer {MaxJsonLength=16*1024*1024};}
        public static string Json(object data){return Codec().Serialize(data);}
        public static Map Parse(string text){return Codec().Deserialize<Map>(text);}
        public static string Str(this Map data,string key){
            object value; return data!=null&&data.TryGetValue(key,out value)?Convert.ToString(value):"";
        }
        public static Map Child(this Map data,string key){
            object value; return data!=null&&data.TryGetValue(key,out value)?value as Map:null;
        }
    }

}
