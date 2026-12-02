import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WritePolicy,confirmedNotApplied} from '../src/write-policy.js';
import {Run} from '../src/runs.js';

test('full access skips approval but preserves failure and cancellation gates',async()=>{
  const policy=new WritePolicy(),run=new Run('s');
  await policy.authorize(run,'word_set_format',{},true);
  assert.equal(run.events.some(e=>e.type==='approval.requested'),false);
  assert.equal(run.events[0].type,'approval.auto-approved');
  policy.fail();await assert.rejects(policy.authorize(run,'word_set_format',{},true),/禁止继续写入/);
  const stopped=new Run('s');stopped.stop();
  await assert.rejects(new WritePolicy().authorize(stopped,'word_set_format',{},true));
});

test('only structured pre-write failures allow recovery, including MCP error prefix',()=>{
  const error={ok:false,error:{code:'STALE_TARGET',execution_status:'not_applied'}};
  assert.equal(confirmedNotApplied([{text:JSON.stringify(error)}]),true);
  assert.equal(confirmedNotApplied([{text:'Error executing tool word_set_paragraph_spacing: '+JSON.stringify(error)}]),true);
  for(const text of ['timeout','not_applied',JSON.stringify({ok:false,error:{code:'STALE_TARGET'}}),JSON.stringify({ok:false,error:{code:'PARTIAL_APPLY'}})])assert.equal(confirmedNotApplied([{text}]),false);
});

test('rejection prevents reapproval through a different writing tool',async()=>{
  const policy=new WritePolicy(),run=new Run('s');
  const first=policy.authorize(run,'word_replace_text',{text:'one'});
  run.decide(run.events[0].data.id as string,false);
  await assert.rejects(first,/拒绝/);
  const count=run.events.length;
  await assert.rejects(policy.authorize(run,'word_delete_range',{}),/本轮不再允许/);
  assert.equal(run.events.length,count);
});

test('stopping does not settle an in-flight write before its result',async()=>{
  const policy=new WritePolicy(),run=new Run('s');
  const authorization=policy.authorize(run,'word_replace_text',{});
  run.decide(run.events[0].data.id as string,true);await authorization;
  let release!:(result:string)=>void;
  const operation=policy.observe(new Promise<string>(resolve=>{release=resolve}));
  run.stop();let settled=false;
  const settlement=policy.settle().then(()=>{settled=true});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  release('applied');assert.equal(await operation,'applied');await settlement;
  assert.equal(settled,true);
});

test('transport failure disables later writes in the same turn',async()=>{
  const policy=new WritePolicy();
  await assert.rejects(policy.observe(Promise.reject(new Error('timeout'))),/timeout/);
  await assert.rejects(policy.authorize(new Run('s'),'word_insert_text',{}),/禁止继续写入/);
});
