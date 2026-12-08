import {mkdir,readFile,writeFile,rename,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {RunMetrics} from './context-metrics.js';

const safe=(id:string)=>{if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw new Error('无效上下文标识');return id};
export class ContextStore{
  private static writes=new Map<string,Promise<void>>();
  constructor(private root:string){}
  path(sessionId:string,...parts:string[]){return join(this.root,'context',safe(sessionId),...parts.map(safe))}
  async write(sessionId:string,runId:string,name:string,value:unknown){
    const dir=this.path(sessionId,'runs',runId),file=join(dir,safe(name)+'.json'),snapshot=JSON.stringify(value);
    const next=(ContextStore.writes.get(file)??Promise.resolve()).catch(()=>{}).then(async()=>{
      await mkdir(dir,{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';
      await writeFile(temp,snapshot,{encoding:'utf8',mode:0o600});await rename(temp,file);
    });ContextStore.writes.set(file,next);
    try{await next}finally{if(ContextStore.writes.get(file)===next)ContextStore.writes.delete(file)}
  }
  async read(sessionId:string,runId:string,name:string){return JSON.parse(await readFile(join(this.path(sessionId,'runs',runId),safe(name)+'.json'),'utf8'))}
  async runs(sessionId:string){return readdir(this.path(sessionId,'runs')).catch(()=>[])}
  async findMetrics(runId:string):Promise<RunMetrics>{
    safe(runId);const dirs=await readdir(join(this.root,'context'),{withFileTypes:true}).catch(()=>[]);
    for(const dir of dirs)if(dir.isDirectory()){try{return await this.read(dir.name,runId,'metrics')}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}}
    throw new Error('任务统计不存在');
  }
  async recover(){
    const dirs=await readdir(join(this.root,'context'),{withFileTypes:true}).catch(()=>[]);
    for(const s of dirs)if(s.isDirectory())for(const r of await readdir(this.path(s.name,'runs')).catch(()=>[])){
      try{const m=await this.read(s.name,r,'metrics');if(m.status==='running'){
        m.status='interrupted';for(const c of m.compactions??[])if(c.status==='running')c.status='interrupted';await this.write(s.name,r,'metrics',m);
      }}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
      try{const task=await this.read(s.name,r,'task');if(task.status==='running'){
        for(const op of task.operations??[]){if(op.status==='started')op.status='unknown';if(op.status==='awaiting_approval')op.status='cancelled'}
        task.status='interrupted';task.interrupted=true;await this.write(s.name,r,'task',task);
      }}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
    }
  }
  async putRequirements(sessionId:string,id:string,text:string){
    const directory=this.path(sessionId,'requirements');
    await mkdir(directory,{recursive:true});
    await writeFile(join(directory,safe(id)+'.txt'),text,{encoding:'utf8',flag:'wx'});
  }
  async getRequirements(sessionId:string,id:string){
    return readFile(join(this.path(sessionId,'requirements'),safe(id)+'.txt'),'utf8');
  }
  async removeRequirements(sessionId:string,id:string){
    await rm(join(this.path(sessionId,'requirements'),safe(id)+'.txt'),{force:true});
  }
  async flush(sessionId:string){const base=this.path(sessionId);await Promise.all([...ContextStore.writes].filter(([path])=>path.startsWith(base+ '\\')||path.startsWith(base+'/')).map(([,task])=>task.catch(()=>{})))}
  async delete(sessionId:string){await this.flush(sessionId);await rm(this.path(sessionId),{recursive:true,force:true,maxRetries:5,retryDelay:100})}
}
