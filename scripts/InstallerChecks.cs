using System;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace YCore.Setup {
    static partial class Program {
        public static class Checks {
            static void Require(bool ok){if(!ok)throw new Exception("Unexpected check result");}
            static void Expect<T>(Action operation) where T:Exception {
                try{operation();}catch(T){return;}
                throw new Exception("Expected "+typeof(T).Name);
            }
            static void CheckDialog(bool installed){
                Exception error=null;
                EventHandler inspect=null;
                inspect=delegate{
                    if(Application.OpenForms.Count==0)return;
                    Application.Idle-=inspect;
                    var form=Application.OpenForms[0];
                    try{
                        var controls=form.Controls.Cast<Control>().ToArray();
                        var button=controls.OfType<Button>().Single(b=>b.Text=="一键修复");
                        Require(button.Visible==installed);
                        Require(controls.Any(c=>c.Text.Contains("运行组件已就绪")));
                        Require(controls.Any(c=>c.Text==(installed?"覆盖更新":"安装")));
                        Require(controls.All(c=>form.ClientRectangle.Contains(c.Bounds)));
                        if(installed){
                            var input=controls.OfType<TextBox>().Single();
                            input.Text=DefaultHome+"-test";
                            Require(!button.Enabled&&controls.Any(c=>c.Text=="迁移并安装"));
                            input.Text=DefaultHome;
                            button.PerformClick();
                        }else form.DialogResult=DialogResult.Cancel;
                    }catch(Exception e){error=e;form.DialogResult=DialogResult.Cancel;}
                };
                Application.Idle+=inspect;
                var result=Choose(DefaultHome,installed);
                if(error!=null)throw error;
                Require(installed?repair&&Same(result,DefaultHome):result==null);
                repair=false;
            }
            [STAThread] public static int Main(string[] args){
                try{Check(args);return 0;}
                catch(Exception ex){Console.WriteLine(ex.GetType().Name+" "+ex.Message+" "+ex.StackTrace);return 1;}
            }
            static void Check(string[] args){
                Console.WriteLine(WordPath());
                Application.EnableVisualStyles();
                CheckDialog(false);CheckDialog(true);
                Console.WriteLine("Fresh, upgrade, migration, repair dialogs passed");
                VerifyBrowser(Path.GetFullPath("apps/word-addin/dist"));
                Console.WriteLine("Browser version probe passed");
                int count=0;
                EnsureComponents(Dependencies,c=>{count++;return 1;});
                Require(count==0);
                var fake=new Component{Name="Test",Present=()=>false};
                Expect<RestartRequired>(()=>EnsureComponents(new[]{fake},c=>3010));
                Expect<IOException>(()=>EnsureComponents(new[]{fake},c=>1603));
                Expect<IOException>(()=>EnsureComponents(new[]{fake},c=>0));
                bool installed=false;
                fake.Present=()=>installed;
                EnsureComponents(new[]{fake,fake},c=>{count++;installed=true;return 0;});
                Require(count==1&&installed);
                Console.WriteLine("Present, missing, failed, postcheck and reboot branches passed");
                for(int i=0;i<Dependencies.Length;i++){
                    var c=Dependencies[i];
                    var file=Path.Combine(args[0],"check"+i+".exe");
                    try{
                        if(args.Length>1)File.Copy(Path.Combine(args[0],"dep"+i+".exe"),file);else Download(c,file);
                        Console.WriteLine("Downloaded "+new FileInfo(file).Length);
                        using(File.OpenRead(file)){
                            VerifyPublisher(file,c);
                            Expect<InvalidDataException>(()=>VerifyPublisher(file,Dependencies[(i+1)%3]));
                        }
                        using(var data=File.OpenWrite(file)){data.Position=2000;data.WriteByte(71);data.WriteByte(53);}
                        Expect<InvalidDataException>(()=>VerifyPublisher(file,c));
                        Console.WriteLine(c.Name+" download, signature, substitution and tamper checks passed");
                    }finally{File.Delete(file);}
                }
            }
        }
    }
}
