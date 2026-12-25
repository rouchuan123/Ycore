using System;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Collections.Generic;
using Microsoft.Win32;

namespace YCore.Setup {
    static partial class Program {
        static readonly string DefaultHome=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"YCore");
        static string Root;
        static string Current {get{return Path.Combine(Root,"current");}}
        static string Home {get{return Path.GetDirectoryName(Root);}}
        static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
        static string InstalledHome(){
            using(var product=Registry.CurrentUser.OpenSubKey(Product)){
                string value=product==null?null:product.GetValue("InstallHome") as string;
                if(value!=null)return Normalize(value);
                var manifest=Registry.GetValue(@"HKEY_CURRENT_USER\"+Addin,"Manifest",null) as string;
                Uri uri;
                if(manifest!=null&&Uri.TryCreate(manifest.Split('|')[0],UriKind.Absolute,out uri)&&uri.IsFile&&!uri.IsUnc){
                    var version=new FileInfo(uri.LocalPath).Directory;
                    Guid id;
                    if(version!=null&&version.Parent!=null&&version.Parent.Parent!=null&&
                       Guid.TryParseExact(version.Name,"N",out id)&&Same(version.Parent.Name,"Addin")&&
                       Same(Manifest(version.FullName)+"|vstolocal",manifest)){
                        var home=version.Parent.Parent.FullName;
                        if(File.Exists(Path.Combine(home,".ycore-word")))return Normalize(home);
                    }
                }
                return DefaultHome;
            }
        }
        static string Normalize(string path){
            path=path.Trim().Trim('"').Replace('/','\\');
            if(path.Length<3||path[1]!=':'||path[2]!='\\'||!Char.IsLetter(path[0])||path.IndexOf(':',2)>=0)
                throw new InvalidDataException(@"请选择本地磁盘的完整文件夹路径，例如 D:\YCore。");
            var absolute=Path.GetFullPath(path).TrimEnd('\\');
            if(absolute.Length<=2||absolute.Length>66||absolute.IndexOfAny(new[]{'#','%','?'})>=0)
                throw new InvalidDataException(@"请选择磁盘下的专用文件夹，路径不超过 66 个字符，避免 #、% 和 ?。例如 D:\YCore。");
            var drive=new DriveInfo(absolute.Substring(0,3));
            if(!drive.IsReady||drive.DriveType!=DriveType.Fixed||drive.DriveFormat!="NTFS")
                throw new InvalidDataException("请选择可用的本地 NTFS 固定磁盘，确保支持用户权限保护。");
            for(var d=new DirectoryInfo(absolute);d!=null;d=d.Parent)
                if(d.Exists&&(d.Attributes&FileAttributes.ReparsePoint)!=0)
                    throw new InvalidDataException("请选择实际文件夹，不能使用链接或挂载点。");
            return absolute;
        }
        static void PrivateFolder(string path){
            if(Directory.Exists(path)){
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("目录不能是链接。");
                return;
            }
            var rights=new DirectorySecurity();
            rights.SetAccessRuleProtection(true,false);
            foreach(var sid in new[]{WindowsIdentity.GetCurrent().User,new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null),new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid,null)})
                rights.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
            Directory.CreateDirectory(path,rights);
        }
        static void CopyData(string from,string to,List<string> created){
            if((File.GetAttributes(from)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("数据目录包含链接，已停止迁移。");
            if(Directory.Exists(to)||File.Exists(to))throw new IOException("目标中已有同名数据，未覆盖。");
            Directory.CreateDirectory(to);
            created.Add(to);
            foreach(var entry in Directory.EnumerateFileSystemEntries(from)){
                string dest=Path.Combine(to,Path.GetFileName(entry));
                var attrs=File.GetAttributes(entry);
                if((attrs&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException("数据包含链接，已停止迁移。");
                if((attrs&FileAttributes.Directory)!=0){CopyData(entry,dest,created);continue;}
                // Refuse a live writer, including SQLite WAL writers.
                using(var input=new FileStream(entry,FileMode.Open,FileAccess.Read,FileShare.Read))
                using(var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                    created.Add(dest);
                    input.CopyTo(output);
                    output.Flush(true);
                    if(input.Length!=output.Length)throw new IOException("数据复制不完整。");
                }
            }
        }
        static void UndoCopy(List<string> created){
            for(int i=created.Count-1;i>=0;i--){
                var path=created[i];
                try{if(Directory.Exists(path))Directory.Delete(path,false);else File.Delete(path);}
                catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
        static string Choose(string previous,bool installed){
            using(var icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath))
            using(var dialog=new Form{Icon=icon,Text="YCore for Word v0.2.1",Width=570,Height=435,MaximizeBox=false,MinimizeBox=false,
                FormBorderStyle=FormBorderStyle.FixedDialog,StartPosition=FormStartPosition.CenterScreen,AutoScaleMode=AutoScaleMode.Font}){
                var box=new TextBox{Left=20,Top=51,Width=410,Text=previous};
                var browse=new Button{Left=438,Top=48,Width=90,Height=27,Text="浏览…"};
                var hint=new Label{Left=20,Top=91,Width=506,Height=68};
                string word="已检测到 Word x64";
                try{WordPath();}catch(Exception ex){word=ex.Message;}
                var missing=Dependencies.Where(c=>!c.Present()).Select(c=>c.Name).ToArray();
                var environment=new Label{Left=20,Top=156,Width=510,Height=98,Text=word+"\n"+
                    (missing.Length==0?"运行组件已就绪 · .NET 4.8+ / VSTO / WebView2":
                    "缺少："+String.Join("、",missing)+"\n继续后将从微软下载安装缺失组件，可能需要管理员许可或重启。")};
                var fix=new Button{Left=20,Top=329,Width=132,Height=32,Text="一键修复",Visible=installed};
                fix.Click+=(s,e)=>{repair=true;box.Text=previous;dialog.DialogResult=DialogResult.OK;};
                var ok=new Button{Left=306,Top=329,Width=120,Height=30};
                var cancel=new Button{Left=438,Top=329,Width=90,Height=30,Text="取消",DialogResult=DialogResult.Cancel};
                Action update=()=>{
                    bool move=installed&&!Same(box.Text.Trim().TrimEnd('\\'),previous);
                    fix.Enabled=!move;
                    ok.Text=move?"迁移并安装":installed?"覆盖更新":"安装";
                    hint.Text=move?"将复制聊天、模型配置和界面数据到新目录。原数据保留为备份，旧程序将被移除。请选择空目录。":
                        "程序、聊天记录、模型配置和界面数据保存在此目录下。更新只替换程序，保留数据。请使用个人专用文件夹。";
                };
                box.TextChanged+=(s,e)=>update();
                browse.Click+=(s,e)=>{
                    using(var picker=new FolderBrowserDialog{Description="选择 YCore 专用文件夹，选择盘符时自动添加 YCore 子目录。",SelectedPath=box.Text}){
                        if(picker.ShowDialog(dialog)==DialogResult.OK){
                            string p=picker.SelectedPath;
                            box.Text=Same(p,Path.GetPathRoot(p))?Path.Combine(p,"YCore"):p;
                        }
                    }
                };
                ok.Click+=(s,e)=>{
                    try{box.Text=Normalize(box.Text);dialog.DialogResult=DialogResult.OK;}
                    catch(Exception ex){MessageBox.Show(dialog,ex.Message,"YCore");}
                };
                dialog.Controls.AddRange(new Control[]{new Label{Text="安装和数据目录",Left=20,Top=22,Width=480},box,browse,hint,
                    new Label{Left=20,Top=253,Width=510,Height=73,Text="请先退出 Word。安装或修复将注册并信任当前用户的加载项，打开临时 Word 窗口验证启动。修复保留聊天和配置。\n使用远程模型时会按需发送文档内容。"},environment,fix,ok,cancel});
                dialog.AcceptButton=ok;dialog.CancelButton=cancel;
                update();
                return dialog.ShowDialog()==DialogResult.OK?box.Text:null;
            }
        }
    }
}
