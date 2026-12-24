using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

namespace YCore.Setup {
    static partial class Program {
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern IntPtr LoadLibraryEx(string path,IntPtr reserved,uint flags);
        [DllImport("kernel32.dll",CharSet=CharSet.Ansi,ExactSpelling=true)]
        static extern IntPtr GetProcAddress(IntPtr module,string name);
        [DllImport("kernel32.dll")]static extern bool FreeLibrary(IntPtr module);
        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        delegate int GetBrowserVersion(IntPtr folder,out IntPtr value);
        static void VerifyBrowser(string dir){
            var loader=LoadLibraryEx(Path.Combine(dir,"WebView2Loader.dll"),IntPtr.Zero,0x900);
            if(loader==IntPtr.Zero)throw new IOException("无法载入 WebView2Loader.dll。请检查系统权限或安装文件。");
            var version=IntPtr.Zero;
            try{
                var address=GetProcAddress(loader,"GetAvailableCoreWebView2BrowserVersionString");
                if(address==IntPtr.Zero)throw new IOException("WebView2 加载器版本不正确。");
                var get=(GetBrowserVersion)Marshal.GetDelegateForFunctionPointer(address,typeof(GetBrowserVersion));
                if(get(IntPtr.Zero,out version)<0||String.IsNullOrEmpty(Marshal.PtrToStringUni(version)))
                    throw new IOException("未找到可用的 WebView2 浏览器。请修复 Microsoft Edge WebView2 Runtime 后重试。");
            }finally{
                if(version!=IntPtr.Zero)Marshal.FreeCoTaskMem(version);
                FreeLibrary(loader);
            }
        }
        static void VerifyPayload(string dir){
            VerifyBrowser(dir);
            Status("正在检查侧栏文件和本地 Agent");
            foreach(var name in new[]{"YCore.vsto","YCore.dll.manifest","YCore.dll",@"ui\index.html","WebView2Loader.dll",@"runtime\node.exe",@"runtime\apps\agent-server\dist\word-runtime.js"})
                if(!File.Exists(Path.Combine(dir,name)))throw new InvalidDataException("缺少程序文件 "+name);
            var start=new ProcessStartInfo(Path.Combine(dir,@"runtime\node.exe"),@"apps\agent-server\dist\word-runtime.js --check-install"){
                UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.Combine(dir,"runtime")
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            using(var child=Process.Start(start)){
                if(!child.WaitForExit(45000)||child.ExitCode!=0)
                    throw new InvalidOperationException("本地 Agent 加载失败，请检查安全软件是否拦截了 Node.js。");
            }
        }
        delegate bool WindowVisitor(IntPtr handle,IntPtr state);
        [DllImport("user32.dll")]static extern bool EnumWindows(WindowVisitor visit,IntPtr state);
        [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr handle,out int pid);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr handle,StringBuilder name,int length);
        [DllImport("user32.dll")]static extern bool PostMessage(IntPtr handle,int message,IntPtr w,IntPtr l);
        static IntPtr WordWindow(int id){
            IntPtr found=IntPtr.Zero;
            EnumWindows((h,state)=>{
                int pid;
                GetWindowThreadProcessId(h,out pid);
                if(pid==id){
                    var name=new StringBuilder(64);
                    GetClassName(h,name,name.Capacity);
                    if(name.ToString()=="OpusApp"){found=h;return false;}
                }
                return true;
            },IntPtr.Zero);
            return found;
        }
        [DllImport("user32.dll")]static extern bool EnumChildWindows(IntPtr parent,WindowVisitor visit,IntPtr state);
        [DllImport("oleacc.dll")]static extern int AccessibleObjectFromWindow(IntPtr hwnd,uint objectId,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object window);
        static bool IsConnected(IntPtr top,int pid){
            IntPtr view=IntPtr.Zero;
            EnumChildWindows(top,(h,state)=>{
                var name=new StringBuilder(64);
                GetClassName(h,name,name.Capacity);
                if(name.ToString()=="_WwG"){view=h;return false;}
                return true;
            },IntPtr.Zero);
            if(view==IntPtr.Zero)return false;
            var iid=new Guid("00020400-0000-0000-C000-000000000046");
            object window=null,app=null,items=null,item=null;
            try{
                if(AccessibleObjectFromWindow(view,0xfffffff0,ref iid,out window)!=0||window==null)return false;
                int owner;
                GetWindowThreadProcessId(new IntPtr((int)((dynamic)window).Hwnd),out owner);
                if(owner!=pid)return false;
                app=((dynamic)window).Application;
                items=((dynamic)app).COMAddIns;
                item=((dynamic)items).Item(Path.GetFileName(Addin));
                // Inspect the actual startup state. Forcing Connect=true would conceal a disabled add-in.
                return (bool)((dynamic)item).Connect;
            }catch(COMException){return false;}
            finally{
                foreach(object rcw in new[]{item,items,app,window})if(rcw!=null&&Marshal.IsComObject(rcw))Marshal.ReleaseComObject(rcw);
            }
        }
        static void VerifyWord(string dir){
            Status("正在启动独立 Word 空白窗口并验证 YCore");
            using(var key=Registry.CurrentUser.OpenSubKey(Addin))
                if(key==null||!Same(key.GetValue("Manifest") as string,Manifest(dir)+"|vstolocal")||
                    Convert.ToInt32(key.GetValue("LoadBehavior"))!=3)
                    throw new InvalidOperationException("Word 加载项注册回读失败。");
            var start=new ProcessStartInfo(WordPath(),"/w /q"){
                UseShellExecute=false,WindowStyle=ProcessWindowStyle.Minimized,
                WorkingDirectory=Path.GetDirectoryName(WordPath())
            };
            start.EnvironmentVariables["VSTO_SUPPRESSDISPLAYALERTS"]="1";
            using(var word=Process.Start(start)){
                bool loaded=false;
                int pid=word.Id;
                try{
                    var probe=System.Threading.Tasks.Task.Run(()=>{
                        var watch=Stopwatch.StartNew();
                        while(watch.ElapsedMilliseconds<55000&&!word.HasExited){
                            var h=WordWindow(pid);
                            if(h!=IntPtr.Zero&&IsConnected(h,pid))return true;
                            Thread.Sleep(400);
                        }
                        return false;
                    });
                    loaded=probe.Wait(60000)&&probe.Result;
                }finally{
                    // Send a normal close only to the window owned by our new process.
                    // Never quit an existing Word session, kill Word, or suppress save prompts.
                    if(!word.HasExited){
                        var window=WordWindow(word.Id);
                        if(window!=IntPtr.Zero)PostMessage(window,0x10,IntPtr.Zero,IntPtr.Zero);
                        if(!word.WaitForExit(20000))
                            throw new IOException("Word 验证窗口未退出。请检查首次启动或保存提示，关闭 Word 后重试。");
                    }
                }
                if(!loaded)throw new IOException("Word 未确认已连接本次安装的加载项。请先正常打开 Word 完成首次设置，检查禁用项目、WebView2 和 Office 策略，再关闭 Word 重试。");
            }
        }
    }
}
