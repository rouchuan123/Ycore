using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Net;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Win32;

namespace YCore.Setup {
    static partial class Program {
        static Action<string> Status=delegate{};
        static string WordPath(){
            string path=(Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\WINWORD.EXE","","") as string??"").Trim('"');
            if(!File.Exists(path))throw new InvalidOperationException("请先安装桌面版 Microsoft Word x64。");
            using(var r=new BinaryReader(File.Open(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite))){
                r.BaseStream.Position=60;
                r.BaseStream.Position=r.ReadInt32()+4;
                if(r.ReadUInt16()!=0x8664)throw new InvalidOperationException("需要 x64 版 Microsoft Word，无法自动更换 Office 位数。");
            }
            return path;
        }
        static bool HasWebView(){
            const string key=@"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
            foreach(var root in new[]{@"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\",@"HKEY_CURRENT_USER\SOFTWARE\"}){
                Version version;
                if(Version.TryParse(Registry.GetValue(root+key,"pv","") as string,out version)&&version.Major>0)return true;
            }
            return false;
        }
        class Component {
            internal string Name,Url,File,Original,Args;
            internal Func<bool> Present;
        }
        static readonly Component[] Dependencies={
            new Component{Name=".NET Framework 4.8",File="ndp48.exe",Original="NDP48-x86-x64-AllOS-ENU.exe",
                Url="https://download.microsoft.com/download/f/3/a/f3a6af84-da23-40a5-8d1c-49cc10c8e76f/NDP48-x86-x64-AllOS-ENU.exe",Args="/passive /norestart",
                Present=()=>Convert.ToInt32(Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full","Release",0))>=528040},
            new Component{Name="Microsoft VSTO Runtime x64",File="vstor_redist.exe",Original="vstor_redist.exe",
                Url="https://download.microsoft.com/download/8/6/4/8641e164-7796-4b34-81c7-30d24a5bd533/vstor_redist.exe",Args="/quiet /norestart",
                Present=()=>File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonProgramFiles),@"Microsoft Shared\VSTO\10.0\VSTOLoader.dll"))},
            new Component{Name="Microsoft Edge WebView2",File="MicrosoftEdgeWebview2Setup.exe",Original="MicrosoftEdgeUpdateSetup.exe",
                Url="https://go.microsoft.com/fwlink/p/?LinkId=2124703",Args="/silent /install",Present=HasWebView}
        };
        // WinVerifyTrust verifies the signed PE contents and the publisher certificate chain.
        [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]
        struct TrustFile { public uint Size; public string Path; public IntPtr Handle,Subject; }
        [StructLayout(LayoutKind.Sequential)]
        struct TrustData {
            public uint Size;
            public IntPtr Callback,Client;
            public uint UI,Revocation,Choice;
            public IntPtr File;
            public uint StateAction;
            public IntPtr State,Url;
            public uint Flags,Context;
        }
        [DllImport("wintrust.dll",ExactSpelling=true)]
        static extern int WinVerifyTrust(IntPtr hwnd,ref Guid action,ref TrustData data);
        static void VerifyPublisher(string path,Component component){
            var file=new TrustFile{Size=(uint)Marshal.SizeOf(typeof(TrustFile)),Path=path};
            var action=new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
            var data=new TrustData{Size=(uint)Marshal.SizeOf(typeof(TrustData)),UI=2,Choice=1,File=Marshal.AllocHGlobal((int)file.Size)};
            Marshal.StructureToPtr(file,data.File,false);
            try{
                if(WinVerifyTrust(new IntPtr(-1),ref action,ref data)!=0)
                    throw new InvalidDataException("安装文件数字签名无效或不受信任。");
                using(var cert=new X509Certificate2(X509Certificate.CreateFromSignedFile(path))){
                    if(cert.GetNameInfo(X509NameType.SimpleName,false)!="Microsoft Corporation"||
                        !Same(FileVersionInfo.GetVersionInfo(path).OriginalFilename,component.Original))
                        throw new InvalidDataException("安装文件与微软组件不匹配。");
                }
            }finally{
                Marshal.DestroyStructure(data.File,typeof(TrustFile));
                Marshal.FreeHGlobal(data.File);
            }
        }
        static void Download(Component component,string path){
            Status("正在从微软下载 "+component.Name);
            var curl=Path.Combine(Environment.SystemDirectory,"curl.exe");
            if(File.Exists(curl)){
                var options="-q -fsSL --proto =https --proto-redir =https --connect-timeout 30 --max-time 600 --max-filesize 536870912 --output \""+Path.GetFileName(path)+"\" \""+component.Url+"\"";
                using(var p=Process.Start(new ProcessStartInfo(curl,options){
                    CreateNoWindow=true,UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(path)
                })){
                    while(!p.WaitForExit(800)){
                        try{Status("正在下载 "+component.Name+" · "+new FileInfo(path).Length/1048576+" MB");}
                        catch(IOException){}
                    }
                    if(p.ExitCode==0)return;
                }
                File.Delete(path);
            }
            DownloadManaged(component,path);
        }
        static void DownloadManaged(Component component,string path){
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            var url=new Uri(component.Url);
            for(int hop=0;hop<8;hop++){
                if(url.Scheme!="https"||!url.Host.EndsWith(".microsoft.com",StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("下载地址不属于微软 HTTPS 站点。");
                var req=(HttpWebRequest)WebRequest.Create(url);
                req.AllowAutoRedirect=false;
                req.Timeout=req.ReadWriteTimeout=60000;
                using(var response=(HttpWebResponse)req.GetResponse()){
                    if((int)response.StatusCode>=300&&response.Headers["Location"]!=null){
                        url=new Uri(url,response.Headers["Location"]);continue;
                    }
                    if(response.StatusCode!=HttpStatusCode.OK)throw new IOException("未收到完整的安装文件。");
                    using(var input=response.GetResponseStream())
                    using(var output=new FileStream(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                        byte[] bytes=new byte[81920];
                        int n;long last=-1;
                        while((n=input.Read(bytes,0,bytes.Length))>0){
                            output.Write(bytes,0,n);
                            long mb=output.Length/1048576;
                            if(mb>512)throw new IOException("组件文件大小异常。");
                            if(mb!=last){last=mb;Status("正在下载 "+component.Name+" · "+mb+" MB");}
                        }
                    }
                    return;
                }
            }
            throw new IOException("下载重定向次数过多。");
        }
        static int InstallComponent(Component c){
            string dir=Path.Combine(Path.GetTempPath(),"YCore-"+Guid.NewGuid().ToString("N"));
            PrivateFolder(dir);
            var path=Path.Combine(dir,c.File);
            try{
                Download(c,path);
                Status("核验微软签名 · "+c.Name);
                using(File.Open(path,FileMode.Open,FileAccess.Read,FileShare.Read)){
                    VerifyPublisher(path,c);
                    Status("正在安装 "+c.Name+"，请留意系统权限提示");
                    var start=new ProcessStartInfo(path,c.Args){UseShellExecute=true,WorkingDirectory=dir};
                    if(c.File!="MicrosoftEdgeWebview2Setup.exe")start.Verb="runas";
                    using(var child=Process.Start(start)){
                        child.WaitForExit();
                        return child.ExitCode;
                    }
                }
            }finally{
                try{File.Delete(path);Directory.Delete(dir);}catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
        class RestartRequired:Exception {internal RestartRequired(string name):base(name+" 需要重启电脑。请重启后重新运行安装包，未替换 YCore。"){}}
        static void EnsureComponents(IEnumerable<Component> components,Func<Component,int> install){
            foreach(var component in components){
                if(component.Present())continue;
                try{
                    int code=install(component);
                    if(code==3010||code==1641)throw new RestartRequired(component.Name);
                    if(!component.Present())throw new IOException("安装后仍未通过检测，退出码 "+code+"。");
                }catch(RestartRequired){throw;}
                catch(Exception ex){throw new IOException(component.Name+" 安装未完成。"+ex.Message+"\n请检查网络或手动安装后重试。\n"+component.Url,ex);}
            }
        }
    }
}
