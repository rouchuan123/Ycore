// Test production code against the native Word document window provided by our fixture.
using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Collections.Generic;
class Harness {
    [DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint objectId,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object window);
    [STAThread] static void Main(string[] args){
        Console.OutputEncoding=new System.Text.UTF8Encoding(false);
        var serializer=new JavaScriptSerializer();
        var guid=new Guid("00020400-0000-0000-C000-000000000046");
        object win;
        Marshal.ThrowExceptionForHR(AccessibleObjectFromWindow(new IntPtr(long.Parse(args[0])),0xfffffff0,ref guid,out win));
        var type=Assembly.LoadFrom(args[1]).GetType("YCore.WordEngine");
        var engine=type.GetConstructors()[0].Invoke(new[]{win});
        var flags=BindingFlags.Instance|BindingFlags.NonPublic;
        string line;
        while((line=Console.ReadLine())!=null){
            try{
                var input=serializer.Deserialize<Dictionary<string,object>>(line);
                object result=(string)input["op"]=="import"?type.Assembly.GetType("YCore.Attachment").GetMethod("Extract",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,new object[]{"sample.docx",((Dictionary<string,object>)input["args"])["encoded"],"template",true}):
                    (string)input["op"]=="capture"?type.GetMethod("Capture",flags).Invoke(engine,null):
                    type.GetMethod("Execute",flags).Invoke(engine,new object[]{input["op"],input["args"]});
                Console.WriteLine(serializer.Serialize(result));
            }catch(Exception ex){Console.WriteLine(serializer.Serialize(new {error=ex.GetBaseException().Message}));}
        }
    }
}
