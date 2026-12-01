import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.ts';

test('concurrent session creation and saves retain every session across restart',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-store-'));
  try{
    const store=new Store(root);await store.init();
    const sessions=await Promise.all(Array.from({length:30},()=>store.create()));
    await Promise.all(sessions.map(async(s,index)=>{s.messages.push({role:'user',content:`message ${index}`});await store.save(s)}));
    const restored=await new Store(root).list();
    assert.equal(restored.length,30);
    assert.equal(new Set(restored.map(s=>s.id)).size,30);
    for(const s of sessions)assert.deepEqual(restored.find(r=>r.id===s.id)?.messages,s.messages);
  }finally{await rm(root,{recursive:true,force:true})}
});
