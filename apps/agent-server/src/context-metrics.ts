import {createHash} from 'node:crypto';

export const estimateTokens=(value:unknown)=>Math.ceil(Buffer.byteLength(typeof value==='string'?value:JSON.stringify(value)??'','utf8')/3);
export type ModelUsage={kind:'agent'|'title'|'summary';input:number|null;output:number|null;cacheRead:number|null;cacheWrite:number|null;durationMs?:number;firstTextMs?:number};
export type ToolMetric={name:string;bytes:number;estimatedTokens:number;durationMs:number;characters:number;start:number|null;end:number|null;fingerprint:string;repeated:boolean;verification:boolean};
export type RunMetrics={version:1;runId:string;sessionId:string;status:string;requests:ModelUsage[];requestEstimates:{kind:ModelUsage['kind'];tokens:number}[];tools:ToolMetric[];compactions:{status:string;durationMs:number;tokensBefore?:number;estimatedTokensAfter?:number}[];estimatedPeak:number;projections:number;phases?:{copyMs?:number;deliveryMs?:number;totalMs?:number}};
export function newMetrics(runId:string,sessionId:string):RunMetrics{return {version:1,runId,sessionId,status:'running',requests:[],requestEstimates:[],tools:[],compactions:[],estimatedPeak:0,projections:0,phases:{}}}
export function modelUsage(kind:ModelUsage['kind'],usage:any):ModelUsage{
  const n=(key:string)=>typeof usage?.[key]==='number'&&Number.isFinite(usage[key])?usage[key]:null;
  return {kind,input:n('input'),output:n('output'),cacheRead:n('cacheRead'),cacheWrite:n('cacheWrite')};
}
export class ReadMeter{
  private seen=new Map<string,{generation:number;fingerprint:string}>();private generation=0;
  wrote(){this.generation++}
  record(name:string,args:Record<string,unknown>,result:unknown,durationMs:number):ToolMetric{
    const encoded=JSON.stringify(result)??'null',data=result as any;
    const paragraphs=Array.isArray(data?.paragraphs)?data.paragraphs:[];
    const fingerprint=createHash('sha256').update(encoded.replace(/"target_ref":"[^"]*"/g,'"target_ref":""')).digest('hex');
    const key=JSON.stringify([name,args.document_id,args.start,args.max_chars,args.start_paragraph,args.limit,args.view,args.query,args.exact,args.section_path,args.style,args.offset,args.outline_level]);
    const previous=this.seen.get(key);this.seen.set(key,{generation:this.generation,fingerprint});
    const read=/(?:^read$|word_read_|word_search_|word_get_)/.test(name);
    return {name,bytes:Buffer.byteLength(encoded),estimatedTokens:estimateTokens(encoded),durationMs,characters:typeof data?.text==='string'?data.text.length:0,start:data?.start??paragraphs[0]?.start??null,end:data?.end??paragraphs.at(-1)?.end??null,fingerprint,repeated:read&&previous?.generation===this.generation&&previous.fingerprint===fingerprint,verification:read&&previous!==undefined&&previous.generation!==this.generation};
  }
}
