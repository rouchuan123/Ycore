/** Opt-in acceptance against the disposable fixture controller. Never binds user files. */
import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {mkdir,copyFile,readFile,writeFile,rename} from 'node:fs/promises';
import {Store} from '../apps/agent-server/src/store.js';
import {PiRuntime} from '../apps/agent-server/src/agent.js';
import {WordClient} from '../apps/agent-server/src/word-client.js';
import {Run} from '../apps/agent-server/src/runs.js';
import {LongContext} from '../apps/agent-server/src/long-context.js';
const root=resolve('.'),data=join(root,'tmp/context-wps-acceptance/data'),fixture=join(root,'tmp/context-benchmark-fixture');
await mkdir(data,{recursive:true});
for(const f of ['credentials.json','models.json','settings.json'])await copyFile(join(root,'.ycore-web',f),join(data,f));
const models=JSON.parse(await readFile(join(data,'models.json'),'utf8'));
for(const p of Object.values(models.providers) as any[])for(const m of p.models){m.contextWindow=48000;m.maxTokens=4096}
await writeFile(join(data,'models.json'),JSON.stringify(models));
process.env.YCORE_DATA_DIR=data;
for(const flag of ['STRUCTURE','BUDGET','RETRIEVAL','REVIEW'])process.env['YCORE_CONTEXT_'+flag]='1';
const store=new Store(data);let word=new WordClient(root),agent=new PiRuntime(store,word);
const report:any={version:1,environment:'local WPS COM',window:48000,outputReserve:4096,checks:[]};
async function command(action:string){const request=Date.now();const temp=join(fixture,'acceptance.tmp');await writeFile(temp,JSON.stringify({action,request}));await rename(temp,join(fixture,'command.json'));for(let i=0;i<150;i++){try{const s=JSON.parse(await readFile(join(fixture,'state.json'),'utf8'));if(s.request===request)return s}catch{}await new Promise(r=>setTimeout(r,100))}throw new Error('fixture timeout')}
async function bind(){const docs:any=await word.data('word_list_documents');const d=docs.documents.find((d:any)=>d.path?.toLowerCase()===join(fixture,'context-benchmark.docx').toLowerCase());assert.ok(d);return d.document_id}
const record=await store.create();record.editMode='review';record.fullAccess=false;
async function execute(prompt:string,stopAfterBlock=false){const run=new Run(record.id);let stopped=false;const timer=setTimeout(()=>run.stop(),420000);run.subscribe(0,e=>{if(e.type==='context.task'&&stopAfterBlock&&!stopped&&(e.data.coverage as any)?.blocks.some((b:any)=>b.status==='analyzed')){stopped=true;run.stop()}if(e.type==='approval.requested'){run.decide(e.data.id as string,false)}});let error;try{await agent.execute(record,prompt,run)}catch(e){error=String(e)}finally{clearTimeout(timer)}run.finish(run.controller.signal.aborted?'run.stopped':error?'run.failed':'run.completed');const coverage=JSON.parse(await readFile(join(data,'context',record.id,'runs',run.id,'coverage.json'),'utf8'));report.checks.push({runId:run.id,stopped,error,projections:run.metrics.projections,requests:run.metrics.requests.length,blocks:coverage.blocks.map((b:any)=>({id:b.id,status:b.status})),writes:run.events.filter(e=>e.type==='approval.requested').length});await writeFile(join(root,'tmp/context-wps-acceptance/progress.json'),JSON.stringify(report,null,2));return {run,coverage,error}}
try{
 await command('reset');record.documentId=await bind();
 const first=await execute('检查全文术语与数值单位一致性，逐章读取并记录证据。只报告，不修改、不保存、保留修订。',true);
 assert.ok(first.run.controller.signal.aborted);assert.ok(first.coverage.blocks.some((b:any)=>b.status==='analyzed'));
 await agent.close();await word.close();word=new WordClient(root);agent=new PiRuntime(store,word);record.documentId=await bind();
 const second=await execute(`恢复上次检查，先调用 context_resume_review，run_id=${first.run.id}，继续未完成块；保留上次不修改、不保存、保留修订的约束。完整核对后报告单位冲突。`);
 assert.equal(second.error,undefined);assert.ok(second.coverage.blocks.every((b:any)=>b.status==='analyzed'));
 const state=await command('inspect');assert.equal(state.text_unchanged,true);assert.equal(state.revisions,0);
 report.unchanged=true;report.seedFound=second.coverage.blocks.some((b:any)=>b.findings.some((f:any)=>f.finding.includes('10 mm')&&f.finding.includes('10 cm')));assert.ok(report.seedFound);
 const context=new LongContext(data,new Run(record.id),'恢复检查',record.documentId!,'review',false,word);await context.initialize();
 const resume=context.tools().find(t=>t.name==='context_resume_review')!;
 await command('external_edit');await assert.rejects(()=>resume.execute('resume',{run_id:second.run.id},new AbortController().signal,undefined,undefined as any),/身份或历史检查快照不同/);report.externalEditRejected=true;
 const after=await command('inspect');assert.equal(after.text_unchanged,false);
 report.passed=true;
}catch(e){report.passed=false;report.failure=String(e);process.exitCode=1}
finally{await agent.close();await word.close();await writeFile(join(root,'docs/long-context-wps-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));await store.delete(record.id)}
