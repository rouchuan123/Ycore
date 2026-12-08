type Usage={input:number|null;output:number|null;cacheRead:number|null;cacheWrite:number|null;kind:string};
export function ContextStats({metrics,task}:{metrics:any;task:any}){
  if(!metrics&&!task)return null;
  const requests:Usage[]=metrics?.requests??[];
  const sum=(key:'input'|'output'|'cacheRead'|'cacheWrite')=>requests.length&&requests.every(r=>typeof r[key]==='number')?requests.reduce((s,r)=>s+(r[key]??0),0).toLocaleString():'未知';
  const blocks=task?.coverage?.blocks??[];
  return <details className="context-stats"><summary>上下文统计{blocks.length?` · 已分析 ${blocks.filter((b:any)=>b.status==='analyzed').length}/${blocks.length} 块`:''}</summary>
    {metrics&&<>{metrics.phases?.totalMs!==undefined&&<p>总耗时 {(metrics.phases.totalMs/1000).toFixed(1)} 秒{metrics.phases.copyMs!==undefined&&' · 创建副本 '+(metrics.phases.copyMs/1000).toFixed(1)+' 秒'}{metrics.phases.deliveryMs!==undefined&&' · 关闭或交付副本 '+(metrics.phases.deliveryMs/1000).toFixed(1)+' 秒'}</p>}<p>模型请求 {requests.length} 次 · 输入 token {sum('input')} · 输出 {sum('output')} · 缓存读取 {sum('cacheRead')} · 缓存写入 {sum('cacheWrite')}</p>
    <p>单次输入字段峰值 {requests.some(r=>r.input!==null)?Math.max(...requests.map(r=>r.input??0)).toLocaleString():'未知'} token（缓存用量单列，依供应商口径解释）</p>
    <p>请求前估算峰值 {metrics.estimatedPeak?.toLocaleString()} token（估算值） · 工具返回 {((metrics.tools??[]).reduce((s:number,t:any)=>s+t.bytes,0)/1024).toFixed(1)} KB</p>
    <p>同状态重复读取 {(metrics.tools??[]).filter((t:any)=>t.repeated).length} 次 · 修改后复核 {(metrics.tools??[]).filter((t:any)=>t.verification).length} 次 · 压缩 {(metrics.compactions??[]).filter((c:any)=>c.status==='completed').length} 次</p></>}
    {blocks.length>0&&<><p>检查范围：正文。未覆盖页眉、脚注等其他区域。</p><ul>{blocks.map((b:any)=><li key={b.id}>{b.start}–{b.end}：{({pending:'待处理',read:'已读取，待分析',analyzed:'已分析',stale:'文档变化，需重查'} as any)[b.status]??b.status}</li>)}</ul></>}
  </details>
}
