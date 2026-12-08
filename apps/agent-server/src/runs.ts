import {randomUUID} from 'node:crypto';
import {newMetrics,type RunMetrics} from './context-metrics.js';

export type RunEvent={id:number;type:string;data:Record<string,unknown>};
export type Approval={id:string;name:string;arguments:Record<string,unknown>};

/** Owns task lifecycle independently of HTTP connections. */
export class Run {
  readonly id=randomUUID();
  readonly startedAt=Date.now();
  readonly controller=new AbortController();
  readonly sessionId:string;
  readonly metrics:RunMetrics;
  readonly events:RunEvent[]=[];
  private listeners=new Set<(event:RunEvent)=>void>();
  private pending=new Map<string,(approved:boolean)=>void>();
  terminal=false;
  toolCalls=0;
  formatRequested=false;
  constructor(sessionId:string){this.sessionId=sessionId;this.metrics=newMetrics(this.id,sessionId)}
  emit(type:string,data:Record<string,unknown>={}){
    if(this.terminal)return;
    if(type==='tool.started')this.toolCalls++;
    const event:RunEvent={id:this.events.length+1,type,data:{...structuredClone(data),sessionId:this.sessionId}};
    this.events.push(event);
    for(const listener of this.listeners){try{listener(event)}catch{/* A disconnected view cannot stop the task. */}}
  }
  subscribe(after:number,listener:(event:RunEvent)=>void){
    for(const event of this.events)if(event.id>after)listener(event);
    if(!this.terminal)this.listeners.add(listener);
    return ()=>{this.listeners.delete(listener)};
  }
  async approve(name:string,args:Record<string,unknown>):Promise<boolean>{
    if(this.controller.signal.aborted||this.terminal)return false;
    const value:Approval={id:randomUUID(),name,arguments:structuredClone(args)};
    return new Promise(resolve=>{
      this.pending.set(value.id,resolve);
      this.emit('approval.requested',value);
    });
  }
  decide(id:string,approved:boolean){
    const resolve=this.pending.get(id);if(!resolve)return false;
    this.pending.delete(id);resolve(approved);
    this.emit('approval.resolved',{id,approved});return true;
  }
  stop(){
    if(this.terminal)return;
    this.controller.abort();
    for(const id of this.pending.keys())this.decide(id,false);
    this.emit('run.stopping');
  }
  finish(type:'run.completed'|'run.failed'|'run.stopped',error?:string){
    if(this.terminal)return;
    this.metrics.status=type.slice(4);
    this.emit('context.metrics',this.metrics as unknown as Record<string,unknown>);
    for(const id of this.pending.keys())this.decide(id,false);
    this.emit(type,error?{error}:{});this.terminal=true;this.listeners.clear();
  }
}
