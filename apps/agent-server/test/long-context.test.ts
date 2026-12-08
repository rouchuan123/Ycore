import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ReadMeter,modelUsage} from '../src/context-metrics.js';
import {ContextStore} from '../src/context-store.js';
import {projectMessages} from '../src/long-context.js';
import {LongContext,compactToolResult} from '../src/long-context.js';
import {Run} from '../src/runs.js';
import {createApp} from '../src/app.js';
import {Store} from '../src/store.js';

test('usage distinguishes absent fields and zero; reads distinguish verification',()=>{
  assert.equal(modelUsage('agent',undefined).input,null);assert.equal(modelUsage('title',{input:0}).input,0);
  const meter=new ReadMeter(),args={document_id:'d',start:0},data={text:'中文',target_ref:'a',start:0,end:2};
  assert.equal(meter.record('read',args,data,1).repeated,false);
  assert.equal(meter.record('read',args,{...data,target_ref:'b'},1).repeated,true);
  meter.wrote();assert.equal(meter.record('read',args,data,1).verification,true);
  const structure=meter.record('word_read_structure',args,{paragraphs:[{start:3,end:20},{start:20,end:40}]},1);
  assert.equal(structure.start,3);assert.equal(structure.end,40);
  meter.record('word_prepare_format_batch',args,data,1);meter.wrote();
  assert.equal(meter.record('word_prepare_format_batch',args,data,1).verification,false);
});
test('batch model projection deduplicates properties without losing per-target status',()=>{
  const original={results:[{index:1,status:'verified',actual:{font_size:12}},{index:2,status:'verified',actual:{font_size:12}},{index:3,status:'unknown'}]};
  const projected=compactToolResult('word_apply_format_batch',original,'ref');assert.equal(Object.keys(projected.actual_formats).length,1);assert.equal(projected.results[0].actual_ref,projected.results[1].actual_ref);assert.equal(projected.results[2].status,'unknown');assert.ok(original.results[0].actual);
});
test('successful writes retire read snapshots even below the window threshold',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-stale-context-'));const old=process.env.YCORE_CONTEXT_BUDGET;process.env.YCORE_CONTEXT_BUDGET='1';
  try{
    const c=new LongContext(root,new Run('s'),'不保存','doc','review',true,{data:async()=>({})});
    await c.archive('read','word_read_structure',{text:'old'});c.registerRead('read');c.invalidateReads();
    const hook=c.extension('system',[],100000,1000).handlers.get('context')![0];
    const messages=[{role:'toolResult',toolCallId:'read',content:[{type:'text',text:'old'}]}];
    const projected:any=await hook({messages},{} as any);assert.match(projected.messages[0].content[0].text,/stale/);assert.equal(messages[0].content[0].text,'old');
  }finally{if(old===undefined)delete process.env.YCORE_CONTEXT_BUDGET;else process.env.YCORE_CONTEXT_BUDGET=old;await rm(root,{recursive:true,force:true})}
});
test('format overview puts successive structure pages together and survives context projection until a write',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-format-overview-'));
  const calls:number[]=[];
  try{
    const context=new LongContext(root,new Run('s'),'排版','doc','direct',true,{data:async(_name,args)=>{
      const index=Number(args?.start_paragraph);
      calls.push(index);
      return {fingerprint:'live',paragraph_count:2,next_start:index===1?2:null,coverage:'main_body_only',
        formats:{normal:{font_name:'宋体'}},section_paths:{body:[]},
        paragraphs:[{index,start:index-1,end:index,kind:'paragraph',in_table:false,format_id:'normal',section_id:'body',preview:'段落'+index}]};
    }});
    await context.prepareFormatOverview(1000);
    assert.deepEqual(calls,[1,2]);
    const hook=context.extension('system',[],5000,1000).handlers.get('context')![0];
    const messages=[{role:'user',content:'排版'},{role:'assistant',content:'之前的分析'.repeat(2500)}];
    const before:any=await hook({messages},{} as any);
    const entry=before.messages.find((message:any)=>message.content?.[0]?.text?.includes('排版结构快照数据'));
    const overview=JSON.parse(entry.content[0].text.split('\n')[1]);
    assert.equal(overview.next_start,null);
    assert.deepEqual(overview.paragraphs.map((row:unknown[])=>row[0]),[1,2]);
    assert.equal(overview.paragraph_columns[7],'preview');
    context.invalidateReads();
    const after:any=await hook({messages:[messages[0]]},{} as any);
    assert.deepEqual(after.messages,[messages[0]]);
  }finally{await rm(root,{recursive:true,force:true})}
});
test('review coverage cannot be analyzed before read and invalidates on external edits',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-review-'));const previous=process.env.YCORE_CONTEXT_REVIEW;process.env.YCORE_CONTEXT_REVIEW='1';
  let fingerprint='v1';const word={data:async(name:string)=>name==='word_read_structure'?{fingerprint,paragraphs:[{start:0,end:10,kind:'paragraph'}],next_start:null}:name==='word_get_document_info'?{path:'E:/fixture.docx'}:{text:'光学实验结果保持一致',start:0,end:10}};
  const context=new LongContext(root,new Run('s'),'全文检查','doc','review',false,word);
  const call=async(name:string,args:any)=>context.tools().find(t=>t.name===name)!.execute('call',args,new AbortController().signal,undefined,undefined as any);
  try{
    await context.initialize();await call('context_plan_review',{dimensions:['术语']});
    await assert.rejects(()=>call('context_record_review',{block_id:'block_0',findings:[]}),/完整读取/);
    await context.observed('word_read_content', {text:'光学实验结果保持一致',start:0,end:10});
    await assert.rejects(()=>call('context_record_review',{block_id:'block_0',findings:[{quote:'不存在',finding:'问题'}]}),/引文/);
    await call('context_record_review',{block_id:'block_0',findings:[]});assert.equal(context.coverage!.blocks[0].status,'analyzed');
    const resumed=new LongContext(root,new Run('s'),'继续全文检查','new-live-id','review',false,word);await resumed.initialize();
    await resumed.tools().find(t=>t.name==='context_resume_review')!.execute('resume',{run_id:context.run.id},new AbortController().signal,undefined,undefined as any);
    assert.equal(resumed.coverage!.blocks[0].status,'analyzed');
    fingerprint='v2';await assert.rejects(()=>call('context_review_status',{}),/文档已变化/);assert.equal(context.coverage!.blocks[0].status,'stale');
  }finally{if(previous===undefined)delete process.env.YCORE_CONTEXT_REVIEW;else process.env.YCORE_CONTEXT_REVIEW=previous;await rm(root,{recursive:true,force:true})}
});
test('projection preserves calls, failures, current evidence and user constraints',()=>{
  const messages:any[]=[{role:'user',content:'不保存，拒绝删除'}, {role:'assistant',content:[{type:'toolCall',id:'old',name:'read',arguments:{}}]}, {role:'toolResult',toolCallId:'old',content:[{type:'text',text:'x'.repeat(30000)}]},...Array.from({length:8},()=>({role:'user',content:'不修改正文'})),{role:'assistant',content:[{type:'toolCall',id:'current',name:'read',arguments:{}}]},{role:'toolResult',toolCallId:'current',content:[{type:'text',text:'current exact text'}]}];
  const original=JSON.stringify(messages),projected=projectMessages(messages,new Map([['old','run:evidence_1']]),1000);
  assert.equal(projected.length,messages.length);assert.equal(JSON.stringify(messages),original);assert.match(JSON.stringify(projected[2]),/evidence_1/);assert.deepEqual(projected[0],messages[0]);
  messages[2].isError=true;assert.deepEqual(projectMessages(messages,new Map([['old','x']]),1000)[2],messages[2]);
});
test('low budget extension retains refusal, review constraints and successful receipts after restart',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-budget-resume-')),old=process.env.YCORE_CONTEXT_BUDGET;process.env.YCORE_CONTEXT_BUDGET='1';
  try{
    const run=new Run('s'),context=new LongContext(root,run,'不保存、保留正文、保留修订，拒绝删除','doc','review',false,{data:async()=>({})});
    await context.initialize();context.state.operations.push({id:'write1',name:'word_set_format',status:'applied'});context.state.unresolved.push('用户拒绝删除，不得重复申请');await context.save();
    const payload={text:'证据'.repeat(12000)};await context.archive('old','word_read_content',payload);
    const messages=[{role:'user',content:context.state.goal},{role:'assistant',content:[{type:'toolCall',id:'old',name:'word_read_content',arguments:{}}]},{role:'toolResult',toolCallId:'old',content:[{type:'text',text:JSON.stringify(payload)}]},{role:'assistant',content:[{type:'toolCall',id:'new',name:'word_read_content',arguments:{}}]},{role:'toolResult',toolCallId:'new',content:[{type:'text',text:'当前编辑原文'}]}];
    const restored=new LongContext(root,new Run('s'),'继续','doc','review',false,{data:async()=>({})});await restored.initialize();
    const hook=restored.extension('系统约束',[],8000,1024).handlers.get('context')![0];const projected:any=await hook({messages},{} as any);
    assert.equal(restored.run.metrics.projections,1);assert.match(JSON.stringify(projected),/保留正文/);assert.match(JSON.stringify(projected),/用户拒绝删除/);assert.match(JSON.stringify(projected),/write1/);assert.match(JSON.stringify(projected),/applied/);assert.match(JSON.stringify(projected),/当前编辑原文/);
    assert.equal(projected.messages.filter((m:any)=>m.role==='toolResult').length,2);
    assert.equal(messages[2].content![0].text,JSON.stringify(payload));
  }finally{if(old===undefined)delete process.env.YCORE_CONTEXT_BUDGET;else process.env.YCORE_CONTEXT_BUDGET=old;await rm(root,{recursive:true,force:true})}
});
test('context storage rejects traversal, serializes snapshots and recovers interrupted metrics',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-long-')),store=new ContextStore(root);
  try{
    assert.throws(()=>store.path('../escape'),/无效/);
    await Promise.all([store.write('s','r','metrics',{status:'running',sequence:1}),store.write('s','r','metrics',{status:'running',sequence:2})]);
    await store.write('s','task-only','task',{status:'running',operations:[{status:'started'},{status:'awaiting_approval'}]});
    await store.recover();const metrics=await store.findMetrics('r');assert.equal(metrics.status,'interrupted');assert.equal((metrics as any).sequence,2);
    const recovered=await store.read('s','task-only','task');assert.equal(recovered.status,'interrupted');assert.deepEqual(recovered.operations.map((op:any)=>op.status),['unknown','cancelled']);
    await store.delete('s');await assert.rejects(()=>store.findMetrics('r'));
  }finally{await rm(root,{recursive:true,force:true})}
});
test('metrics events are immutable and deletion waits for queued persistence',async()=>{
  const run=new Run('s');run.emit('context.metrics',run.metrics as any);run.metrics.requests.push(modelUsage('agent',{input:12}));assert.equal((run.events[0].data.requests as any[]).length,0);
  const root=await mkdtemp(join(tmpdir(),'ycore-delete-'));const store=new ContextStore(root);
  try{const pending=Array.from({length:20},(_,i)=>store.write('s','r','metrics',{index:i}));await store.delete('s');await Promise.all(pending);await assert.rejects(()=>store.findMetrics('r'))}finally{await rm(root,{recursive:true,force:true})}
});
test('metrics and task APIs survive restart and delete with their session',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-metrics-api-')),store=new Store(root);await store.init();const session=await store.create(),contexts=new ContextStore(root);
  session.lastRun={id:'r',status:'running'};await store.save(session);await contexts.write(session.id,'r','metrics',{version:1,status:'running'});await contexts.write(session.id,'r','task',{version:1,goal:'test'});
  const app=await createApp(store,{data:async()=>({}),close:async()=>{}},{execute:async()=>{},configure:async()=>{},close:async()=>{}});const headers={host:'127.0.0.1:3210'};
  try{
    assert.equal((await app.inject({url:'/api/runs/r/metrics',headers})).json().status,'interrupted');
    assert.equal((await app.inject({url:`/api/sessions/${session.id}/context-state`,headers})).json().task.goal,'test');
    await app.inject({method:'DELETE',url:`/api/sessions/${session.id}`,headers});assert.equal((await app.inject({url:'/api/runs/r/metrics',headers})).statusCode,400);
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
