using System;
using System.Collections.Generic;
namespace YCore {
    using Map=Dictionary<string,object>;
    internal sealed partial class AssistantPanel {
        internal readonly string Id=Guid.NewGuid().ToString("N");
        readonly Runtime runtime;
        readonly WordEngine engine;
        readonly HashSet<string> pending=new HashSet<string>();
        readonly HashSet<string> operations=new HashSet<string>();
        bool stopped,control;
        string run;
#if WORD_PROBE
        async void CaptureView(string name){
            if(Environment.GetEnvironmentVariable("YCORE_SMOKE")!="1")return;
            try{
                await System.Threading.Tasks.Task.Delay(240);
                if(IsDisposed)return;
                string path=System.IO.Path.Combine(Environment.GetEnvironmentVariable("YCORE_TEST_DATA"),name+".png");
                using(var stream=System.IO.File.Create(path))
                    await browser.CoreWebView2.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,stream);
            }catch(Exception ex){Trace.Mark(ex.GetType().Name);}
        }
#endif
        void Post(object value){
            if(!IsDisposed && browser.CoreWebView2!=null)browser.CoreWebView2.PostWebMessageAsJson(Wire.Json(value));
        }
        internal void Disconnected(){
            const string error="本地 AI 服务已断开，请检查文档后重新连接。";
            foreach(var id in pending)Post(new {id,error});
            pending.Clear();
            if(run!=null)Post(new { @event="run",data=new {run,type="end",error}});
            run=null;
        }
        void FromUi(string json){
            string id=null;
            try {
                var message=Wire.Parse(json);
                id=message.Str("id");
                var method=message.Str("method");
                var parameters=message.Child("params");
                if(method=="mentions"){
                    if(run!=null||!(parameters["control"] is bool)||!(bool)parameters["control"])throw new InvalidOperationException();
                    Post(new {id,data=engine.Execute("mentions",parameters)});
                    return;
                }
                // Cancellation and consent must still work while Word is busy.
                var document=method=="send"||method=="history"||method=="deleteHistory"||method=="init"?engine.Key:null;
                if(method=="send"){
                    if(run!=null)throw new InvalidOperationException("请等待当前任务结束");
                    stopped=false;
                    operations.Clear();
                    var prefs=parameters.Child("preferences");
                    var file=parameters.Child("attachment");
                    if(file!=null){
                        var name=file.Str("name");
                        parameters["attachment"]=Attachment.Extract(name,file.Str("base64"),parameters.Str("text"),file.Str("stylesOnly")=="True");
                    }
                    control=prefs["control"] is bool && (bool)prefs["control"];
                    if(control)parameters["selection"]=engine.Capture();
                    run=parameters.Str("run");
                }
                if(method=="stop"&&parameters.Str("run")==run){stopped=true;Trace.Mark("stop received");}
                pending.Add(id);
                runtime.Send(new {panel=Id,id,method,parameters,document,temporary=engine.TemporaryKey,firstSaved=engine.FirstSavedKey});
            }catch(Exception ex){
                Trace.Mark(ex.GetType().Name);
                Post(new {id,error=ex is InvalidOperationException?ex.Message:"暂时无法获取 Word 上下文，请关闭弹窗或重新选择正文。"});
            }
        }
        void StartAudit(string task,string request,Map args){
            object result=null;
            var slices=engine.AuditSlices(args,value=>result=value).GetEnumerator();
            int last=-1;
            Action advance=null;
            advance=()=>{
                try{
                    if(IsDisposed||run!=task){slices.Dispose();return;}
                    if(stopped)throw new InvalidOperationException("已停止格式检查");
                    if(slices.MoveNext()){
                        int percent=slices.Current;
                        if(last<0||percent>=last+5){
                            Post(new {@event="run",data=new {run=task,type="progress",text="检查段落格式 "+percent+"%"}});
                            last=percent;
                        }
                        var timer=new System.Windows.Forms.Timer{Interval=1};
                        timer.Tick+=(s,e)=>{timer.Dispose();advance();};
                        timer.Start();
                        return;
                    }
                    slices.Dispose();
                    Post(new {@event="run",data=new {run=task,type="progress",text=""}});
                    runtime.Send(new {panel=Id,toolId=request,result});
                }catch(Exception e){
                    slices.Dispose();
                    runtime.Send(new {panel=Id,toolId=request,error=e is InvalidOperationException?e.Message:"格式检查中断，请重新检查文档。"});
                }
            };
            advance();
        }
        internal void Receive(Map message){
            var request=message.Str("toolId");
            if(request!=""){
                try{
                    if(!control||run==null||stopped||message.Str("run")!=run)throw new InvalidOperationException("任务已失效");
                    var args=message.Child("args");
                    var op=message.Str("operation");
                    if(op=="audit"){StartAudit(run,request,args);return;}
                    switch(op){
                        case "undo":case "edit":case "patch":case "comment":case "compose":case "convertTextEquations":case "format":case "deliver":
                            var key=args.Str("requestId");
                            if(key.Length!=64||!operations.Add(key))throw new InvalidOperationException("操作重复或缺少请求标识");
                            break;
                    }
                    var result=engine.Execute(op,args);
                    runtime.Send(new {panel=Id,toolId=request,result});
                }catch(Exception e){
                    Trace.Mark(e.GetType().Name);
                    runtime.Send(new {panel=Id,toolId=request,error=e is InvalidOperationException?e.Message:"Word 未确认操作结果，请检查文档，勿重复写入。"});
                }
                return;
            }
            pending.Remove(message.Str("id"));
            var data=message.Child("data");
            if((data.Str("type")=="end"||message.ContainsKey("error"))&&message.Str("run")==run)run=null;
            if(message.Str("event")=="run")Trace.Mark(data.Str("type"));
            else Trace.Mark(message.ContainsKey("error")?"request error":"request success");
            Post(message);
#if WORD_PROBE
            if(data.Str("type")=="step")StopOnProgress();
            if(data.Str("type")=="approve")CaptureView("approval");
            if(data!=null&&data.ContainsKey("current")&&run==null)CaptureView("chat");
#endif
        }
    }
}
