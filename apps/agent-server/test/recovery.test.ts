import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {createApp} from '../src/app.js';

test('restart keeps conversation but invalidates Word binding and reports interrupted work',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-recovery-'));
  const store=new Store(root);await store.init();const s=await store.create();
  s.documentId='old-process-doc';s.documentName='important.docx';s.piPath='preserved-session.jsonl';
  s.messages=[{role:'user',content:'edit selected paragraph'}];
  s.lastRun={id:'old-run',status:'running'};await store.save(s);
  const app=await createApp(store,{data:async()=>{throw new Error('must not reconnect automatically')},close:async()=>{}},
    {configure:async()=>{},execute:async()=>{},close:async()=>{}});
  try{
    const restored=(await app.inject({url:`/api/sessions/${s.id}`,headers:{host:'127.0.0.1:3210'}})).json();
    assert.equal(restored.documentId,undefined);
    assert.equal(restored.documentName,'important.docx');
    assert.equal(restored.piPath,s.piPath);
    assert.deepEqual(restored.messages,s.messages);
    assert.equal(restored.lastRun.status,'interrupted');
    assert.match(restored.lastRun.error,/检查 Word/);
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
