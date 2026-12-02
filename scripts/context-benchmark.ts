/** Opt-in real-model benchmark. Only binds the explicitly named disposable document. */
import {resolve,join} from 'node:path';
import {mkdir,writeFile,readFile,rename} from 'node:fs/promises';
import {Store} from '../apps/agent-server/src/store.js';
import {PiRuntime} from '../apps/agent-server/src/agent.js';
import {WordClient} from '../apps/agent-server/src/word-client.js';
import {Run} from '../apps/agent-server/src/runs.js';
import {createHash} from 'node:crypto';
const fixture=process.env.YCORE_BENCHMARK_FIXTURE;
if(!fixture)throw new Error('必须设置 YCORE_BENCHMARK_FIXTURE 指向独立测试 DOCX；不能使用用户文档。');
const root=resolve('.'),data=resolve(process.env.YCORE_DATA_DIR??'.ycore-web'),out=resolve(process.env.YCORE_BENCHMARK_OUTPUT??'tmp/context-benchmark');
await mkdir(out,{recursive:true});
const store=new Store(data),word=new WordClient(root),agent=new PiRuntime(store,word);
const tasks=[['format','将正文全部设为双倍行距，保留标题，不改文字，不保存。'],['local','读取第2段，将其润色得更简练，不改变事实，不保存。'],['headings','将所有已应用标题1样式的段落设为黑体22磅，不影响正文，不保存。'],['summary','分章总结全文，报告覆盖范围，不修改文档。'],['consistency','检查全文术语与数值单位一致性，逐章读取，给出带原文证据的问题，不修改文档。']];
const reports:any[]=[];
async function command(action:string,request:number){const directory=resolve(fixture!,'..'),temp=join(directory,'command-'+request+'.tmp');await writeFile(temp,JSON.stringify({action,request}));await rename(temp,join(directory,'command.json'))}
async function textHash(documentId:string){const hash=createHash('sha256');let start:number|null=0;do{const page:any=await word.data('word_read_content',{document_id:documentId,start,max_chars:20000,view:'text'});hash.update(page.text);start=page.next_start}while(start!==null);return hash.digest('hex')}
try{
 for(const [task,prompt] of tasks.filter(([name])=>!process.env.YCORE_BENCHMARK_TASK||name===process.env.YCORE_BENCHMARK_TASK||(process.env.YCORE_BENCHMARK_TASK==='remaining'&&name!=='format')))for(const optimized of [false,true].filter(mode=>!process.env.YCORE_BENCHMARK_MODE||String(mode)===process.env.YCORE_BENCHMARK_MODE))for(let repetition=0;repetition<(task==='format'?3:1);repetition++){
  // Fixture controller resets only its own document. Request/ack avoids racing a previous run.
  const request=Date.now();await command('reset',request);
  const deadline=Date.now()+15000;while(true){try{if(JSON.parse(await readFile(join(resolve(fixture,'..'),'state.json'),'utf8')).request===request)break}catch{}if(Date.now()>deadline)throw new Error('测试文档控制器未确认重置');await new Promise(r=>setTimeout(r,200))}
  for(const flag of ['STRUCTURE','RETRIEVAL','REVIEW','BUDGET'])process.env['YCORE_CONTEXT_'+flag]=optimized?'1':'0';
  const docs:any=await word.data('word_list_documents'),doc=docs.documents.find((d:any)=>d.path?.toLowerCase()===resolve(fixture).toLowerCase());if(!doc)throw new Error('未找到独立测试文档');
  const record=await store.create();record.documentId=doc.document_id;record.documentName=doc.name;record.editMode='review';record.fullAccess=true;
  const beforeHash=await textHash(doc.document_id);
  const run=new Run(record.id),started=Date.now(),timer=setTimeout(()=>run.stop(),300000);let error:string|undefined;
  try{await agent.execute(record,prompt,run);if(run.controller.signal.aborted)error='任务超时或中止，不计入成功样本'}catch(e){error=e instanceof Error?e.message:String(e)}finally{clearTimeout(timer)}
  const inspectRequest=Date.now();await command('inspect',inspectRequest);
  let actual:any;const inspectDeadline=Date.now()+15000;
  while(Date.now()<inspectDeadline){try{const state=JSON.parse(await readFile(join(resolve(fixture,'..'),'state.json'),'utf8'));if(state.request===inspectRequest){actual=state;break}}catch{}await new Promise(r=>setTimeout(r,200))}
  if(!actual)error??='未获取独立 Word 验证，不计入成功样本';
  if(actual)actual.text_unchanged=beforeHash===await textHash(doc.document_id);
  if(task==='format'&&actual?.text_unchanged===false)error??='格式操作改变原文';
  run.finish(error?'run.failed':'run.completed',error);
  const coverage=await readFile(join(data,'context',record.id,'runs',run.id,'coverage.json'),'utf8').then(JSON.parse).catch(()=>undefined);
  reports.push({task,optimized,repetition,durationMs:Date.now()-started,error,actual,coverage,metrics:run.metrics});
  await writeFile(join(out,'results.json'),JSON.stringify(reports,null,2));
  console.log(JSON.stringify({task,optimized,repetition,error,input:run.metrics.requests.reduce((n,r)=>n+(r.input??0),0)}));
  await store.delete(record.id);
 }
}finally{await agent.close();await word.close()}
