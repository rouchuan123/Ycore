import {spawn} from 'node:child_process';
import {Store} from './store.js';
import type {Credential, CredentialStore, AuthOperationOptions} from '@earendil-works/pi-ai';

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

export class Credentials implements CredentialStore {
  private store:Store;
  private writes:Promise<unknown>=Promise.resolve();
  private cache?:{ciphertext:string;records:Promise<Record<string,Credential>>};
  constructor(store:Store){this.store=store}
  private async records():Promise<Record<string,Credential>>{
    const saved=await this.store.read<{ciphertext?:string}>('credentials.json',{});
    if(!saved.ciphertext)return {};
    // pi checks multiple providers concurrently. Decrypt a file revision once,
    // while still observing token rotations written by another store instance.
    if(this.cache?.ciphertext!==saved.ciphertext){
      const records=protect(saved.ciphertext,true).then(text=>{
        const values:Record<string,string|Credential>=JSON.parse(text);
        return Object.fromEntries(Object.entries(values).map(([id,value])=>[id,typeof value==='string'?{type:'api_key' as const,key:value}:value]));
      });
      this.cache={ciphertext:saved.ciphertext,records};
    }
    return structuredClone(await this.cache.records);
  }
  async load():Promise<Record<string,string>>{
    return Object.fromEntries(Object.entries(await this.records()).flatMap(([id,c])=>c.type==='api_key'&&c.key?[[id,c.key]]:[]));
  }
  async read(provider:string,options?:AuthOperationOptions){options?.signal?.throwIfAborted();return (await this.records())[provider]}
  async list(options?:AuthOperationOptions){options?.signal?.throwIfAborted();return Object.entries(await this.records()).map(([providerId,c])=>({providerId,type:c.type}))}
  private enqueue<T>(operation:()=>Promise<T>):Promise<T>{
    const task=this.writes.catch(()=>{}).then(operation);this.writes=task;return task;
  }
  async modify(provider:string,fn:(current:Credential|undefined)=>Promise<Credential|undefined>,options?:AuthOperationOptions){
    return this.enqueue(async()=>{
      options?.signal?.throwIfAborted();
      const values=await this.records();const next=await fn(values[provider]);
      if(next){
        options?.signal?.throwIfAborted();values[provider]=next;
        await this.store.write('credentials.json',{ciphertext:await protect(JSON.stringify(values))});
      }
      return next??values[provider];
    });
  }
  async delete(provider:string,options?:AuthOperationOptions){
    await this.enqueue(async()=>{
      options?.signal?.throwIfAborted();const values=await this.records();delete values[provider];
      await this.store.write('credentials.json',{ciphertext:await protect(JSON.stringify(values))});
    });
  }
  async set(provider:string,key:string){
    await this.modify(provider,async()=>({type:'api_key',key}));
  }
}
