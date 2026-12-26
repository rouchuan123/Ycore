using System;
using System.Linq;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Xml.Linq;
using Microsoft.Win32;

[assembly:AssemblyTitle("YCore for Word")]
[assembly:AssemblyInformationalVersion("v0.3.0")]
[assembly:AssemblyFileVersion("0.3.0.0")]
[assembly:AssemblyVersion("0.3.0.0")]
namespace YCore.Setup {
    static partial class Program {
        const string Addin=@"Software\Microsoft\Office\Word\Addins\YCore.Word";
        const string Inclusion=@"Software\Microsoft\VSTO\Security\Inclusion\39dcd084-7284-49cb-b665-88cb1bba2678";
        const string Product=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\YCoreWord";

        static readonly string Self=Assembly.GetExecutingAssembly().Location;
        static string Manifest(string dir){return new Uri(Path.Combine(dir,"YCore.vsto")).AbsoluteUri;}
        static string Active(){
            if(!File.Exists(Current))return null;
            string name=File.ReadAllText(Current);
            Guid id;
            if(!Guid.TryParseExact(name,"N",out id))throw new InvalidDataException("安装记录无效。");
            return Path.Combine(Root,name);
        }
        static void Register(string dir){
            var xml=XDocument.Load(Path.Combine(dir,"YCore.vsto"));
            XNamespace ds="http://www.w3.org/2000/09/xmldsig#";
            var rsa=xml.Descendants(ds+"RSAKeyValue").First();
            string pub="<RSAKeyValue><Modulus>"+rsa.Element(ds+"Modulus").Value+"</Modulus><Exponent>"+rsa.Element(ds+"Exponent").Value+"</Exponent></RSAKeyValue>";
            using(var k=Registry.CurrentUser.CreateSubKey(Inclusion)){
                k.SetValue("Url",Manifest(dir)); k.SetValue("PublicKey",pub);
            }
            using(var k=Registry.CurrentUser.CreateSubKey(Addin)){
                k.SetValue("Description","YCore for Word");
                k.SetValue("FriendlyName","YCore");
                k.SetValue("Manifest",Manifest(dir)+"|vstolocal");
                k.SetValue("LoadBehavior",3,RegistryValueKind.DWord);
            }
            using(var k=Registry.CurrentUser.CreateSubKey(Product)){
                k.SetValue("DisplayName","YCore for Word");
                k.SetValue("DisplayVersion","0.3.0");
                k.SetValue("Publisher","YCore");
                k.SetValue("DisplayIcon",Path.Combine(Root,"YCore-Remove.exe"));
                k.SetValue("InstallLocation",Home);
                k.SetValue("InstallHome",Home);
                k.SetValue("UninstallString","\""+Path.Combine(Root,"YCore-Remove.exe")+"\" /remove");
            }
        }
        static void Unregister(){
            foreach(var subkey in new[]{Addin,Inclusion,Product})Registry.CurrentUser.DeleteSubKey(subkey,false);
        }
        static void RemovePayload(string dir){
            if(dir==null||!Directory.Exists(dir))return;
            if(Path.GetDirectoryName(dir)!=Root||(File.GetAttributes(dir)&FileAttributes.ReparsePoint)!=0)
                throw new InvalidDataException("安装目录无效。");
            // Only remove files listed by this release. Retain any other user files.
            foreach(var file in File.ReadAllLines(Path.Combine(dir,"payload.list"))){
                string path=Path.GetFullPath(Path.Combine(dir,file));
                if(!path.StartsWith(dir+"\\",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
                for(string parent=Path.GetDirectoryName(path);parent!=dir;parent=Path.GetDirectoryName(parent))
                    if(Directory.Exists(parent)&&(File.GetAttributes(parent)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException();
                File.Delete(path);
            }
            File.Delete(Path.Combine(dir,"payload.list"));
            DeleteEmpty(dir);
        }
        static void DeleteEmpty(string dir){
            foreach(string child in Directory.GetDirectories(dir))
                if((File.GetAttributes(child)&FileAttributes.ReparsePoint)==0)DeleteEmpty(child);
            if(!Directory.EnumerateFileSystemEntries(dir).Any())Directory.Delete(dir);
        }
        static bool repair;
        static bool IsInstalled(){
            return File.Exists(Current)||File.Exists(Path.Combine(Home,".ycore-word"))&&
                Registry.GetValue(@"HKEY_CURRENT_USER\"+Product,"InstallHome",null)!=null;
        }
        // Only recover a missing marker from this product's own manifest under its recorded root.
        static string PreviousDirectory(){
            if(!repair)return Active();
            if(!IsInstalled())throw new IOException("未找到可修复的安装，请使用安装。");
            try{var path=Active();if(path!=null)return path;}catch(InvalidDataException){}
            string value=Registry.GetValue(@"HKEY_CURRENT_USER\"+Addin,"Manifest",null) as string;
            if(value==null)return null;
            Uri uri;
            if(Uri.TryCreate(value.Split('|')[0],UriKind.Absolute,out uri)&&uri.IsFile){
                var dir=Path.GetDirectoryName(uri.LocalPath);
                Guid id;
                if(Same(Path.GetDirectoryName(dir),Root)&&Guid.TryParseExact(Path.GetFileName(dir),"N",out id)&&
                   Same(Manifest(dir)+"|vstolocal",value))return dir;
            }
            throw new IOException("已有加载项注册指向其他来源，无法安全修复。");
        }
        static Action SaveRegistration(string path){
            using(var k=Registry.CurrentUser.OpenSubKey(path)){
                if(k==null)return ()=>Registry.CurrentUser.DeleteSubKey(path,false);
                var values=k.GetValueNames().Select(n=>new {name=n,kind=k.GetValueKind(n),value=k.GetValue(n,null,RegistryValueOptions.DoNotExpandEnvironmentNames)}).ToArray();
                return ()=>{
                    using(var dest=Registry.CurrentUser.CreateSubKey(path)){
                        foreach(var n in dest.GetValueNames())if(!values.Any(v=>Same(v.name,n)))dest.DeleteValue(n,false);
                        foreach(var item in values)dest.SetValue(item.name,item.value,item.kind);
                    }
                };
            }
        }
        static void RequireWordClosed(){
            if(Process.GetProcessesByName("WINWORD").Any(p=>p.SessionId==Process.GetCurrentProcess().SessionId))
                throw new InvalidOperationException("请先保存文档并关闭 Microsoft Word，再重试。");
        }
        static void Run(bool remove,string destination){
            RequireWordClosed();
            Status("检查运行环境及安装记录");
            var previous=Home;
            var originalRoot=Root;
            var old=PreviousDirectory();
            using(var k=Registry.CurrentUser.OpenSubKey(Addin))
                if(k!=null&&!(repair&&k.GetValue("Manifest")==null)&&(old==null||!String.Equals((string)k.GetValue("Manifest"),Manifest(old)+"|vstolocal",StringComparison.OrdinalIgnoreCase)))
                    throw new InvalidOperationException("发现其他来源的 YCore 注册，未覆盖。");
            if(remove){
                if(old==null)return;
                Unregister();
                RemovePayload(old);
                File.Delete(Current);
                var uninstaller=Path.Combine(Root,"YCore-Remove.exe");
                if(!String.Equals(Self,uninstaller,StringComparison.OrdinalIgnoreCase))File.Delete(uninstaller);
                return;
            }
            var home=Normalize(destination);
            bool moving=!Same(previous,home);
            if(moving&&(home.StartsWith(previous+"\\",StringComparison.OrdinalIgnoreCase)||previous.StartsWith(home+"\\",StringComparison.OrdinalIgnoreCase)))
                throw new IOException("新旧安装目录不能相互包含。");
            bool known=File.Exists(Path.Combine(home,".ycore-word"));
            if(moving&&Directory.Exists(home)&&Directory.EnumerateFileSystemEntries(home).Any()&&(old!=null||!known))
                throw new IOException("请选择空的专用目录。已有文件或另一套聊天数据不会被覆盖。");
            if(moving&&File.Exists(Path.Combine(home,"Addin","current")))throw new IOException("目标已有其他安装，未覆盖。");
            if(repair&&moving)throw new IOException("修复仅适用于原安装目录。");
            WordPath();
            EnsureComponents(Dependencies,InstallComponent);
            RequireWordClosed();
            Status("部署 YCore v0.3.0");
            PrivateFolder(home);
            Root=Path.Combine(home,"Addin");
            PrivateFolder(Root);
            if(!repair&&old==null&&File.Exists(Current))throw new IOException("目标已有安装记录。");
            var created=new System.Collections.Generic.List<string>();
            var name=Guid.NewGuid().ToString("N");
            var dir=Path.Combine(Root,name);
            Directory.CreateDirectory(dir);
            using(var archive=new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"),ZipArchiveMode.Read)){
                File.WriteAllLines(Path.Combine(dir,"payload.list"),archive.Entries.Select(e=>e.FullName));
                string marker=Current+"."+name;
                string removeExe=Path.Combine(Root,"YCore-Remove.exe");
                string pending=removeExe+"."+name;
                string backup=pending+".old";
                var restore=new[]{SaveRegistration(Addin),SaveRegistration(Inclusion),SaveRegistration(Product)};
                bool installed=false,registered=false;
                try {
                    archive.ExtractToDirectory(dir);
                    VerifyPayload(dir);
                    if(moving&&old!=null)Status("复制并核对用户数据");
                    foreach(string data in new[]{"Word","WebView"}){
                        var source=Path.Combine(previous,data);
                        var target=Path.Combine(home,data);
                        if(moving&&old!=null&&Directory.Exists(source)){
                            string staging=Path.Combine(Root,"data-"+name+"-"+data);
                            CopyData(source,staging,created);
                            Directory.Move(staging,target);
                            for(int i=0;i<created.Count;i++)
                                if(created[i]==staging||created[i].StartsWith(staging+"\\",StringComparison.OrdinalIgnoreCase))
                                    created[i]=target+created[i].Substring(staging.Length);
                        }else{
                            bool fresh=!Directory.Exists(target);
                            PrivateFolder(target);
                            if(fresh)created.Add(target);
                        }
                    }
                    if(!known){
                        string stamp=Path.Combine(home,".ycore-word");
                        using(File.Create(stamp)){}
                        created.Add(stamp);
                    }
                    File.WriteAllText(marker,name);
                    File.Copy(Self,pending,false);
                    if(File.Exists(removeExe))File.Replace(pending,removeExe,backup);
                    else File.Move(pending,removeExe);
                    installed=true;
                    RequireWordClosed();
                    registered=true;
                    Register(dir);
                    VerifyWord(dir);
                    if(!File.Exists(Current))File.Move(marker,Current);
                    else File.Replace(marker,Current,null);
                }catch{
                    Status("验证或安装失败，恢复原安装");
                    if(registered)foreach(var reset in restore)reset();
                    UndoCopy(created);
                    if(installed){
                        if(File.Exists(backup))File.Replace(backup,removeExe,null);
                        else File.Delete(removeExe);
                    }
                    File.Delete(pending);
                    File.Delete(marker);
                    RemovePayload(dir);
                    if(moving&&!Directory.EnumerateFileSystemEntries(Root).Any())Directory.Delete(Root);
                    throw;
                }
                try{File.Delete(backup);}catch(IOException){cleanupWarning=true;}catch(UnauthorizedAccessException){cleanupWarning=true;}
            }
            if(old!=null){
                try{
                    if(moving){
                        File.Delete(Path.Combine(originalRoot,"current"));
                        var previousExe=Path.Combine(originalRoot,"YCore-Remove.exe");
                        if(!Same(previousExe,Self))File.Delete(previousExe);
                    }
                    if(moving){var targetRoot=Root;Root=originalRoot;try{RemovePayload(old);}finally{Root=targetRoot;}}
                    else RemovePayload(old);
                }catch(Exception){cleanupWarning=true;}
            }
        }
        static bool cleanupWarning;
        [STAThread] static int Main(string[] args){
            bool remove=args.Contains("/remove");
            bool quiet=args.Contains("/quiet");
            repair=!remove&&args.Contains("/repair");
            bool created;
            using(var mutex=new Mutex(true,@"Local\YCoreWordInstaller",out created)){
                if(!created){if(!quiet)MessageBox.Show("已有安装或修复任务在运行。","YCore");return 2;}
                try {
                    var previous=InstalledHome();
                    Root=Path.Combine(previous,"Addin");
                    var arg=args.FirstOrDefault(a=>a.StartsWith("/dir=",StringComparison.OrdinalIgnoreCase));
                    string destination=arg==null?previous:arg.Substring(5);
                    if(quiet){Run(remove,destination);return cleanupWarning?4:0;}
                    Application.EnableVisualStyles();
                    if(remove){
                        if(MessageBox.Show("移除 Word 加载项？将保留模型配置、会话和用户文档。","YCore",MessageBoxButtons.OKCancel)!=DialogResult.OK)return 1;
                    }else{
                        destination=repair?previous:Choose(previous,IsInstalled());
                        if(destination==null)return 1;
                    }
                    Exception failure=null;
                    using(var icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath))
                    using(var logo=icon.ToBitmap())
                    using(var progress=new Form{Icon=icon,Text="YCore for Word v0.3.0",Width=490,Height=128,StartPosition=FormStartPosition.CenterScreen,ControlBox=false}){
                        var message=new Label{Text=remove?"正在卸载…":"正在安装，请稍候…",Dock=DockStyle.Top,Height=56,Padding=new Padding(56,0,8,0),TextAlign=System.Drawing.ContentAlignment.MiddleLeft};
                        message.Controls.Add(new PictureBox{Image=logo,Left=12,Top=12,Width=32,Height=32,SizeMode=PictureBoxSizeMode.Zoom});
                        progress.Controls.Add(message);
                        Status=text=>progress.BeginInvoke((Action)(()=>message.Text=text));
                        progress.Controls.Add(new ProgressBar{Style=ProgressBarStyle.Marquee,Dock=DockStyle.Bottom});
                        progress.Shown+=async(s,e)=>{try{await Task.Run(()=>Run(remove,destination));}catch(Exception ex){failure=ex;}progress.Close();};
                        Application.Run(progress);
                    }
                    if(failure!=null)throw failure;
                    MessageBox.Show(remove?"已卸载，数据保留在 "+previous:(repair?"修复完成。":"安装完成。")+"Word 加载项与本地 Agent 已通过启动检查。\n请在 Word 的“开始”选项卡中打开 YCore。\n"+Home+
                        (!Same(previous,Home)&&File.Exists(Path.Combine(previous,"Word","word.sqlite"))?"\n原数据仍保留在 "+previous:"")+
                        (cleanupWarning?"\n部分旧程序文件未清理，请稍后检查。":""),"YCore");
                    return 0;
                }catch(Exception e){
                    if(!quiet)MessageBox.Show(e.Message,"YCore v0.3.0 · 操作未完成");
                    else File.WriteAllText(Path.Combine(Path.GetTempPath(),"YCore-setup-error.log"),e.GetType().Name+" "+e.HResult+" "+e.Message);
                    return e is RestartRequired?3010:3;
                }
            }
        }
    }
}
