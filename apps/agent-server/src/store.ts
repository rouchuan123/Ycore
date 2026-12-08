import {mkdir, readFile, rename, writeFile, rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ContextStore} from './context-store.js';

export type Download={id:string;name:string};
export type FormatRequirements={id:string;name:string};
export type ChatMessage={role:'user'|'assistant';content:string;download?:Download};
export type SessionRecord={id:string;title:string;editMode?:'review'|'direct';fullAccess?:boolean;documentId?:string;documentName?:string;documentPath?:string|null;piPath?:string;requirements?:FormatRequirements;messages:ChatMessage[];updatedAt:string;lastRun?:{id:string;status:'running'|'completed'|'failed'|'stopped'|'interrupted';error?:string;startedAt?:number;durationMs?:number;toolCalls?:number}};
export type Settings={provider:string;model:string;baseUrl?:string;mode?:'catalog'|'custom';api?:'openai-completions'|'openai-responses'|'anthropic-messages';contextWindow?:number;maxTokens?:number};
export class Store {
  private writes:Promise<unknown>=Promise.resolve();
  readonly root:string;
  constructor(root:string){this.root=root}
  async init(){await mkdir(this.root,{recursive:true});}
  async read<T>(file:string,fallback:T):Promise<T>{try{return JSON.parse(await readFile(join(this.root,file),'utf8'))}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return fallback;throw e}}
  private enqueue<T>(operation:()=>Promise<T>):Promise<T>{const task=this.writes.catch(()=>{}).then(operation);this.writes=task;return task}
  private async replace(file:string,value:unknown){const target=join(this.root,file),tmp=target+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(value,null,2),{mode:0o600});await rename(tmp,target)}
  async write(file:string,value:unknown){const snapshot=structuredClone(value);await this.enqueue(()=>this.replace(file,snapshot))}
  async list(){return this.read<SessionRecord[]>('sessions.json',[])}
  async get(id:string){const found=(await this.list()).find(s=>s.id===id);if(!found)throw new Error('会话不存在');return found}
  async create(){const s:SessionRecord={id:randomUUID(),title:'新的文档会话',messages:[],updatedAt:new Date().toISOString()};await this.save(s);return s}
  async save(s:SessionRecord){const snapshot=structuredClone(s);snapshot.updatedAt=new Date().toISOString();await this.enqueue(async()=>{const all=await this.list();await this.replace('sessions.json',[snapshot,...all.filter(x=>x.id!==snapshot.id)])});s.updatedAt=snapshot.updatedAt}
  async settings(){return this.read<Settings>('settings.json',{provider:'',model:''})}
  async delete(id:string){await this.enqueue(async()=>{
    const all=await this.list(),record=all.find(s=>s.id===id);
    if(!record)throw new Error('会话不存在');
    if(record.piPath){
      const base=resolve(this.root,'pi-sessions'),target=resolve(record.piPath),local=relative(base,target);
      if(local&&!isAbsolute(local)&&local!=='..'&&!local.startsWith('..\\')&&!local.startsWith('../'))await rm(target,{force:true});
    }
    await this.replace('sessions.json',all.filter(s=>s.id!==id));
    await new ContextStore(this.root).delete(id);
  })}
}
