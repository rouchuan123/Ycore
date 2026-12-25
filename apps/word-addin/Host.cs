using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Office.Tools;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Office = Microsoft.Office.Core;
using Word = Microsoft.Office.Interop.Word;

namespace YCore {
    internal static class Trace {
        static readonly System.Diagnostics.Stopwatch Timer=System.Diagnostics.Stopwatch.StartNew();
        internal static void Mark(string value) {
            if(Environment.GetEnvironmentVariable("YCORE_SMOKE")=="1")
                try { File.AppendAllText(Path.Combine(Path.GetTempPath(),"YCore-test-"+System.Diagnostics.Process.GetCurrentProcess().Id+".log"),Timer.ElapsedMilliseconds+" "+value+"\n"); } catch(IOException) {}
        }
    }
    [ComVisible(true), ClassInterface(ClassInterfaceType.AutoDual)]
    public sealed class HomeRibbon : Office.IRibbonExtensibility {
        readonly Action<Word.Window> toggle;
        internal HomeRibbon(Action<Word.Window> toggle) { this.toggle = toggle; }
        public string GetCustomUI(string ribbonId) {
            return @"<customUI xmlns='http://schemas.microsoft.com/office/2009/07/customui'>
              <ribbon><tabs><tab idMso='TabHome'>
                <group id='YCoreHome' label='YCore'>
                  <button id='YCoreOpen' label='YCore' size='large' getImage='GetYCoreImage'
                          screentip='打开或收起 YCore' onAction='ShowAssistant'/>
                </group>
              </tab></tabs></ribbon></customUI>";
        }
        public System.Drawing.Bitmap GetYCoreImage(Office.IRibbonControl control) {
            using(var stream=typeof(HomeRibbon).Assembly.GetManifestResourceStream("YCore.ico"))
            using(var icon=new System.Drawing.Icon(stream,32,32))
                return icon.ToBitmap();
        }
        public void ShowAssistant(Office.IRibbonControl control) {
            Trace.Mark("Ribbon click"); try { toggle((Word.Window)control.Context); }
            catch(Exception ex) { Trace.Mark(ex.ToString()); if(Environment.GetEnvironmentVariable("YCORE_SMOKE")!="1")MessageBox.Show("无法打开助手 (" + ex.HResult.ToString("X") + ")", "YCore"); }
        }
    }

    [Microsoft.VisualStudio.Tools.Applications.Runtime.StartupObject(0)]
    public sealed partial class ThisAddIn : AddInBase {
        readonly Microsoft.Office.Tools.Word.ApplicationFactory factory;
        readonly Dictionary<int,CustomTaskPane> windows = new Dictionary<int,CustomTaskPane>();
        CustomTaskPaneCollection panes;
        Word.Application word;
        Runtime runtime;
        public ThisAddIn(Microsoft.Office.Tools.Word.ApplicationFactory factory, IServiceProvider provider)
            : base(factory,provider,"AddIn","ThisAddIn") { this.factory=factory; }
        protected override void Initialize() {
            Trace.Mark("startup");
            base.Initialize();
#if WORD_PROBE
            probeDispatcher=new Control();
            probeDispatcher.CreateControl();
#endif
            word = GetHostItem<Word.Application>(typeof(Word.Application), "Application");
            panes = factory.CreateCustomTaskPaneCollection(null,null,"CustomTaskPanes","CustomTaskPanes",this);
        }
        protected override void FinishInitialization() {
            OnStartup();
            word.DocumentChange += Sweep;
            Trace.Mark("startup done");
        }
        protected override Office.IRibbonExtensibility CreateRibbonExtensibilityObject() {
            return new HomeRibbon(Toggle);
        }
        void Sweep() {
            foreach (int key in new List<int>(windows.Keys)) {
                var pane=windows[key];
                try {
                    var win=(Word.Window)pane.Window;
                    if (win != null && win.Hwnd==key) continue;
                } catch(COMException) { } catch(InvalidComObjectException) { }
                windows.Remove(key);
                try { panes.Remove(pane); } catch(COMException) { }
            }
        }
        void Toggle(Word.Window win) {
            Sweep();
            CustomTaskPane pane;
            if(!windows.TryGetValue(win.Hwnd,out pane)) {
                if(runtime==null)runtime=new Runtime();
                var view=new AssistantPanel(win,runtime);
                pane=panes.Add(view,"YCore",win);
#if WORD_PROBE
                testPanel=view;
#endif
                windows.Add(win.Hwnd,pane);
                pane.DockPosition=Office.MsoCTPDockPosition.msoCTPDockPositionRight;
                pane.Width=400;
                pane.Visible=true;
                Trace.Mark("Pane created"); view.Start();
            } else {
                pane.Visible=!pane.Visible;
                Trace.Mark(pane.Visible?"reopened":"hidden");
            }
        }
        protected override void OnShutdown() {
#if WORD_PROBE
            if(probeDispatcher!=null)probeDispatcher.Dispose();
#endif
            if (word!=null) word.DocumentChange -= Sweep;
            if (panes!=null) panes.Dispose();
            if(runtime!=null)runtime.Dispose();
            windows.Clear();
            base.OnShutdown();
        }
    }

    internal sealed partial class AssistantPanel : UserControl {
        readonly WebView2 browser = new WebView2 { Dock=DockStyle.Fill };
        readonly Word.Window window;
        internal AssistantPanel(Word.Window win, Runtime connection) {
            window=win;
            runtime=connection;
            engine=new WordEngine(win);
            runtime.Add(this);
            Disposed+=(s,e)=>runtime.Remove(this);
            Controls.Add(browser);
        }
        internal async void Start() {
            try {
                var root=Path.GetDirectoryName(new Uri(typeof(AssistantPanel).Assembly.CodeBase).LocalPath);
                Trace.Mark(root); var profile=Path.Combine(Runtime.Home,"WebView");
                if(Environment.GetEnvironmentVariable("YCORE_SMOKE")=="1")
                    profile=Path.Combine(Environment.GetEnvironmentVariable("YCORE_TEST_DATA"),"WebView");
                var env=await CoreWebView2Environment.CreateAsync(null,profile);
                if(IsDisposed)return;
                await browser.EnsureCoreWebView2Async(env);
                if(IsDisposed)return;
                var web=browser.CoreWebView2;
                web.WebMessageReceived+=(s,e)=>{
                    if(e.Source=="https://panel.ycore.invalid/index.html"){
                        var raw=e.WebMessageAsJson;
                        BeginInvoke((Action)(()=>FromUi(raw)));
                    }
                };
                web.Settings.AreHostObjectsAllowed=false;
                web.Settings.AreDevToolsEnabled=false;
                web.Settings.AreDefaultContextMenusEnabled=false;
                web.NavigationStarting += (s,e)=>e.Cancel=!e.Uri.StartsWith("https://panel.ycore.invalid/",StringComparison.Ordinal);
                web.NewWindowRequested += (s,e)=> {
                    e.Handled=true;
                    Uri target;
                    if(e.IsUserInitiated && Uri.TryCreate(e.Uri,UriKind.Absolute,out target) && target.Scheme=="https")
                        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(target.AbsoluteUri){UseShellExecute=true});
                };
                web.SetVirtualHostNameToFolderMapping("panel.ycore.invalid",Path.Combine(root,"ui"),CoreWebView2HostResourceAccessKind.Deny);
                web.NavigationCompleted+=(s,e)=>Trace.Mark(e.WebErrorStatus.ToString()); web.Navigate("https://panel.ycore.invalid/index.html");
            } catch(Exception ex) {
                if(IsDisposed)return;
                Trace.Mark(ex.ToString()); browser.Visible=false;
                Controls.Add(new Label {Dock=DockStyle.Fill,Text="无法初始化 YCore，请检查 WebView2 运行时。("+ex.HResult.ToString("X")+")"});
            }
        }
    }
}
