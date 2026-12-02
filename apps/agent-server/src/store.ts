import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

export type ChatMessage={role:'user'|'assistant';content:string};
export type SessionRecord={id:string;title:string;documentId?:string;documentName?:string;documentPath?:string|null;piPath?:string;messages:ChatMessage[];updatedAt:string;lastRun?:{id:string;status:'running'|'completed'|'failed'|'stopped'|'interrupted';error?:string}};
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
}
