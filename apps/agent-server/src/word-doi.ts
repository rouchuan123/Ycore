import {setTimeout as pause} from 'node:timers/promises';

export function identifiers(text:string){
  const found=new Set<string>();
  for(const match of text.matchAll(/(?<![a-z0-9])10\.\d{4,9}\/[-._;()/:a-z0-9]+/gi)){
    let id=match[0].toLowerCase().replace(/[.;:]+$/,'');
    while(id.endsWith(')')&&id.split(')').length>id.split('(').length)id=id.slice(0,-1);
    if(id.length<=240&&/[a-z0-9]/.test(id.slice(id.indexOf('/')+1))&&!id.includes('//')&&!id.split('/').some(x=>x==='.'||x==='..'))found.add(id);
  }
  return [...found];
}

type Entry={doi:string;source:string;status:string;title?:string;authors?:string[];journal?:string;year?:number;volume?:string;issue?:string;pages?:string;retrieved?:string};
function field(value:unknown){
  return typeof value==='string'?value.replace(/<[^>]{1,200}>/g,'').replace(/\s+/g,' ').trim().slice(0,512):'';
}
export function crossrefClient(get:typeof fetch=fetch,interval=1100){
  const cache=new Map<string,Entry>();
  let queue=Promise.resolve(),next=0;
  async function lookup(doi:string,signal:AbortSignal):Promise<Entry>{
    if(identifiers(doi)[0]!==doi)throw Error('DOI 格式无效');
    const source='https://api.crossref.org/works/'+encodeURIComponent(doi);
    const fail=(status:string)=>({doi,source,status});
    const cached=cache.get(doi);
    if(cached&&Date.now()-Date.parse(cached.retrieved!)<3600000)return cached;
    if(next-Date.now()>5000)return fail('服务暂时限流，请稍后重试');
    await pause(Math.max(0,next-Date.now()),undefined,{signal});
    signal.throwIfAborted();
    next=Date.now()+interval;
    try{
      const response=await get(source,{headers:{accept:'application/json','user-agent':'YCore-for-Word/0.1'},redirect:'error',
        signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
      if(!response.ok){
        await response.body?.cancel();
        if(response.status===429||response.status===503)next=Date.now()+60000;
        return fail(response.status===404?'Crossref 未收录或未找到':'查询失败 HTTP '+response.status);
      }
      const reader=response.body?.getReader();
      if(!reader)return fail('没有可读取的元数据');
      let total=0;
      const chunks:Uint8Array[]=[];
      while(true){
        const part=await reader.read();
        if(part.done)break;
        total+=part.value.length;
        if(total>4*1024*1024){await reader.cancel();return fail('元数据过大')}
        chunks.push(part.value);
      }
      const data=JSON.parse(Buffer.concat(chunks).toString('utf8')).message;
      if(field(data?.DOI).toLowerCase()!==doi)return fail('返回标识符不一致，未核实');
      const title=field(data.title?.[0]);
      if(!title)return fail('未返回题名，需人工核对');
      const year=data.published?.['date-parts']?.[0]?.[0];
      const entry:Entry={doi,source,status:'已取得注册元数据，仍需比对原文',title,
        authors:Array.isArray(data.author)?data.author.slice(0,12).map((x:any)=>field(x.name)||[field(x.given),field(x.family)].filter(Boolean).join(' ')):[],
        journal:field(data['container-title']?.[0]),year:Number.isInteger(year)?year:undefined,
        volume:field(data.volume),issue:field(data.issue),pages:field(data.page),retrieved:new Date().toISOString()};
      if(cache.size>=200)cache.delete(cache.keys().next().value!);
      cache.set(doi,entry);
      return entry;
    }catch{
      signal.throwIfAborted();
      return fail('网络或响应异常，未核实');
    }
  }
  return (doi:string,signal:AbortSignal)=>{
    const result=queue.then(()=>{signal.throwIfAborted();return lookup(doi,signal)});
    queue=result.then(()=>{},()=>{});
    return result;
  };
}
export const lookupDoi=crossrefClient();
