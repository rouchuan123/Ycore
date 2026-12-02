import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.ts';

test('deletion persists and removes only the owned conversation history',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-delete-'));
  try{
    const store=new Store(root);await store.init();
    const first=await store.create(),second=await store.create();
    await mkdir(join(root,'pi-sessions'));
    first.piPath=join(root,'pi-sessions','first.jsonl');await writeFile(first.piPath,'history');await store.save(first);
    await store.delete(first.id);
    assert.deepEqual((await new Store(root).list()).map(s=>s.id),[second.id]);
    await assert.rejects(readFile(first.piPath),{code:'ENOENT'});
    const document=join(root,'report.docx');await writeFile(document,'untouched');
    second.piPath=document;await store.save(second);await store.delete(second.id);
    assert.equal(await readFile(document,'utf8'),'untouched');
    assert.deepEqual(await store.list(),[]);
  }finally{await rm(root,{recursive:true,force:true})}
});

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
