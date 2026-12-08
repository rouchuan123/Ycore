import {Run} from './runs.js';

export function confirmedNotApplied(content:Array<{text:string}>):boolean{
  return content.some(item=>{try{
    const data=JSON.parse(item.text.slice(item.text.indexOf('{')));
    return data.ok===false&&data.error?.execution_status==='not_applied';
  }catch{return false}});
}

/** Per-turn gate: a rejection cannot be bypassed by changing the tool or arguments. */
export class WritePolicy {
  private reason?:string;
  get blocked(){return this.reason}
  private pending=new Set<Promise<unknown>>();
  async authorize(run:Run,name:string,args:Record<string,unknown>,fullAccess=false){
    if(this.reason)throw new Error(this.reason);
    run.controller.signal.throwIfAborted();
    if(fullAccess){
      run.emit('approval.auto-approved',{name,arguments:args});
      return;
    }
    if(!await run.approve(name,args)){
      this.reason='用户拒绝或取消了修改，本轮不再允许写入；如需修改请等待新的用户请求';
      throw new Error(this.reason);
    }
    run.controller.signal.throwIfAborted();
  }
  async observe<T>(operation:Promise<T>):Promise<T>{
    this.pending.add(operation);
    try{return await operation}catch(error){this.fail();throw error}finally{this.pending.delete(operation)}
  }
  fail(){this.reason='此前写操作未成功确认，本轮禁止继续写入，请先检查 Word'}
  async settle(){await Promise.allSettled(this.pending)}
}
