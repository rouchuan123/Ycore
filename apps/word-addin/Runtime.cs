using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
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

    // A single child runtime per Word process. No listening TCP port.
    sealed class Runtime : IDisposable {
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool GetNamedPipeClientProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe,out uint pid);
        readonly Dictionary<string,AssistantPanel> clients=new Dictionary<string,AssistantPanel>();
        readonly System.Windows.Forms.Control dispatcher=new System.Windows.Forms.Control();
        readonly SemaphoreSlim writing=new SemaphoreSlim(1);
        NamedPipeServerStream pipe;
        StreamWriter writer;
        Process child;
        Task connecting;
        bool disposed;
        internal static readonly string Root=Path.GetDirectoryName(new Uri(typeof(Runtime).Assembly.CodeBase).LocalPath);
        // The host always lives under <home>/Addin/<version>.
        internal static readonly string Home=Directory.GetParent(Root).Parent.FullName;
        public Runtime(){dispatcher.CreateControl();}
        public void Add(AssistantPanel panel){clients[panel.Id]=panel;}
        public void Remove(AssistantPanel panel){
            clients.Remove(panel.Id);
            if(writer!=null)Send(new {panel=panel.Id,method="detach"});
        }
        async Task Connect(){
            var name="ycore-"+Guid.NewGuid().ToString("N");
            var rights=new PipeSecurity();
            rights.SetAccessRuleProtection(true,false);
            rights.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
            var stream=new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,65536,65536,rights);
            pipe=stream;
            var node=Path.Combine(Root,"runtime","node.exe");
            var main=Path.Combine(Root,"runtime","apps","agent-server","dist","word-runtime.js");
            #if WORD_PROBE
            if(Environment.GetEnvironmentVariable("YCORE_SMOKE")=="1"&&!File.Exists(node)){
                node=Environment.GetEnvironmentVariable("YCORE_TEST_NODE");
                main=Path.GetFullPath(Path.Combine(Root,@"..\..\agent-server\dist\word-runtime.js"));
            }
            #endif
            if(!File.Exists(node)||!File.Exists(main))throw new FileNotFoundException("缺少本地运行时");
            var config=new ProcessStartInfo(node,"\""+main+"\" "+name){
                UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(main)
            };
            config.EnvironmentVariables["YCORE_WORD_HOME"]=Home;
            config.EnvironmentVariables.Remove("NODE_OPTIONS");
            config.EnvironmentVariables.Remove("NODE_PATH");
            child=Process.Start(config);
            var ready=Task.Factory.FromAsync(stream.BeginWaitForConnection,stream.EndWaitForConnection,null);
            if(await Task.WhenAny(ready,Task.Delay(30000))!=ready)throw new TimeoutException();
            await ready;
            uint pid;
            if(!GetNamedPipeClientProcessId(stream.SafePipeHandle,out pid)||pid!=child.Id)throw new UnauthorizedAccessException();
            writer=new StreamWriter(stream,new UTF8Encoding(false)){AutoFlush=true,NewLine="\n"};
            Trace.Mark("runtime ready");
            Read(stream);
        }
        async void Read(NamedPipeServerStream stream){
            try {
                using(var reader=new StreamReader(stream,new UTF8Encoding(false))){
                    while(stream==pipe){
                        var line=await reader.ReadLineAsync().ConfigureAwait(false);
                        if(line==null)break;
                        var message=Wire.Parse(line);
                        dispatcher.BeginInvoke((Action)(()=>Dispatch(stream,message)));
                    }
                }
            } catch(Exception ex){Trace.Mark(ex.GetType().Name);}
            if(!disposed)try {dispatcher.BeginInvoke((Action)(()=>{if(pipe==stream)Reset();}));}catch(InvalidOperationException){}
        }
        void Dispatch(NamedPipeServerStream stream,Map message){
            if(stream!=pipe)return;
            AssistantPanel panel;
            if(!clients.TryGetValue(message.Str("panel"),out panel)||panel.IsDisposed)return;
            try {panel.Receive(message);}catch(Exception ex){Trace.Mark(ex.GetType().Name);}
        }
        void Reset(){
            if(pipe!=null)pipe.Dispose();
            if(child!=null)child.Dispose();
            child=null;pipe=null;writer=null;connecting=null;
            foreach(var client in clients.Values)client.Disconnected();
        }
        public async void Send(object message){
            if(disposed)return;
            Task attempt=null;
            try {
                if(connecting==null)connecting=Connect();
                attempt=connecting;
                await attempt;
                if(attempt!=connecting||disposed)return;
                var current=writer;
                await writing.WaitAsync();
                try {if(current!=null&&current==writer)await current.WriteLineAsync(Wire.Json(message));}
                finally {writing.Release();}
            } catch(Exception ex){Trace.Mark(ex.GetType().Name);if(attempt==connecting&&!disposed)Reset();}
        }
        public void Dispose(){disposed=true;clients.Clear();Reset();dispatcher.Dispose();}
    }
}
