import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cleanSessionTitle,titleContext} from '../src/session-title.js';
import {Store} from '../src/store.js';
import {createApp} from '../src/app.js';

test('AI titles remove wrappers and enforce a Unicode-safe 15 character limit',()=>{
  assert.equal(cleanSessionTitle('标题：“报告正文双倍行距”\n说明'),'报告正文双倍行距');
  assert.equal(Array.from(cleanSessionTitle('😀'.repeat(20))).length,15);
  assert.equal(cleanSessionTitle('  '),'');
  const input=JSON.parse(titleContext(Array.from({length:20},(_,i)=>({role:'user',content:`${i}:`+'a'.repeat(5000)}))));
  assert.equal(input.length,7);assert.ok(input[0].content.startsWith('0:'));assert.ok(input.at(-1).content.startsWith('19:'));
  assert.ok(input.every((m:any)=>m.content.length<=1500));
});

test('completed conversation persists AI title; title failure preserves success and prior title',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-title-')),store=new Store(root);
  let fail=false;
  const app=await createApp(store,{data:async()=>({}),close:async()=>{}},{
    configure:async()=>{},close:async()=>{},execute:async s=>{s.messages.push({role:'assistant',content:'已完成正文行距设置'})},
    summarizeTitle:async s=>{assert.equal(s.messages.at(-1)?.role,'assistant');if(fail)throw new Error('provider unavailable');return '报告正文双倍行距'},
  });
  const headers={host:'127.0.0.1:3210'};
  try{
    const session=await store.create();
    for(const failure of [false,true]){
      fail=failure;
      await app.inject({method:'POST',url:`/api/sessions/${session.id}/messages`,headers,payload:{text:'请调整报告行距'}});
      let current=await store.get(session.id);
      for(let i=0;i<100&&current.lastRun?.status!=='completed';i++){await new Promise(r=>setTimeout(r,10));current=await store.get(session.id)}
      assert.equal(current.lastRun?.status,'completed');assert.equal(current.title,'报告正文双倍行距');
    }
    assert.equal((await new Store(root).get(session.id)).title,'报告正文双倍行距');
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
