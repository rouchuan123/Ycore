type Message = {id?:string; event?:string; data?:any; error?:string};
type Bridge = {
  postMessage(message:unknown):void;
  addEventListener(name:'message', listener:(e:MessageEvent<Message>)=>void):void;
};
const host = (globalThis as {chrome?:{webview?:Bridge}}).chrome?.webview;
const clients=new Map<string,{resolve:(data:any)=>void;reject:(e:Error)=>void}>();
export const activities=new EventTarget();
host?.addEventListener('message',({data:m})=>{
  if(m.event) activities.dispatchEvent(new CustomEvent(m.event,{detail:m.data}));
  const c=m.id && clients.get(m.id);
  if(c && m.id){
    clients.delete(m.id);
    if(m.error)c.reject(new Error(m.error));else c.resolve(m.data);
  }
});
export function call(method:string,params:unknown={}):Promise<any>{
  return new Promise((resolve,reject)=>{
    if(!host)return reject(new Error('请从 Word 中打开 YCore'));
    const id=crypto.randomUUID();
    const timeout=setTimeout(()=>{clients.delete(id);reject(new Error('服务未响应，请检查连接和文档状态'))},120000);
    clients.set(id,{resolve:v=>{clearTimeout(timeout);resolve(v)},reject:e=>{clearTimeout(timeout);reject(e)}});
    host.postMessage({id,method,params});
  });
}
export function modelCommand(action:string,body?:unknown){
  return call('model',{action,body});
}
