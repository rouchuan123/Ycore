import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WritePolicy} from '../src/write-policy.js';
import {Run} from '../src/runs.js';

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
