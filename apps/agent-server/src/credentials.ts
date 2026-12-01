import {spawn} from 'node:child_process';
import {Store} from './store.js';

// Windows DPAPI binds ciphertext to the current Windows account. Keys travel on
// stdin, never in process arguments, logs, browser storage, or API responses.
function protect(value:string,decrypt=false):Promise<string>{
  if(process.platform!=='win32')throw new Error('本地凭据存储需要 Windows');
  const script=decrypt
    ? '$ErrorActionPreference="Stop"; $s=ConvertTo-SecureString ([Console]::In.ReadToEnd()); $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }'
    : '$ErrorActionPreference="Stop"; $s=ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force; [Console]::Out.Write((ConvertFrom-SecureString $s))';
  return new Promise((resolve,reject)=>{
    const encoded=Buffer.from('$env:PSModulePath="$PSHOME\\Modules"; [Console]::InputEncoding=[Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); '+script,'utf16le').toString('base64');
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',encoded],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='';child.stdout.setEncoding('utf8');child.stdout.on('data',part=>output+=part);
    child.stderr.resume();child.stdin.on('error',()=>{});
    const timeout=setTimeout(()=>{child.kill();reject(new Error('Windows 凭据操作超时'))},15000);
    child.on('error',()=>{clearTimeout(timeout);reject(new Error('无法启动 Windows 凭据服务'))});
    child.on('close',code=>{clearTimeout(timeout);if(code===0)resolve(output);else reject(new Error('无法读取或保存 Windows 加密凭据'))});
    child.stdin.end(value);
  });
}

export class Credentials {
  private store:Store;
  constructor(store:Store){this.store=store}
  async load():Promise<Record<string,string>>{
    const saved=await this.store.read<{ciphertext?:string}>('credentials.json',{});
    return saved.ciphertext?JSON.parse(await protect(saved.ciphertext,true)):{};
  }
  async set(provider:string,key:string){
    const values=await this.load();values[provider]=key;
    await this.store.write('credentials.json',{ciphertext:await protect(JSON.stringify(values))});
  }
}
