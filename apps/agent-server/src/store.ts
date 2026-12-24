import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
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
  async settings(){return this.read<Settings>('settings.json',{provider:'',model:''})}
}
