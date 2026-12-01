import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../src/app.js';
import {Store} from '../src/store.js';
import {documentWorkflow} from '../src/workflows.js';

test('context views use only bound document and do not start an Agent',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-context-'));
  const calls:Array<{name:string;args:unknown}>=[];
  const store=new Store(root);await store.init();const s=await store.create();
  const app=await createApp(store,{data:async(name,args)=>{calls.push({name,args});return {text:'live text'}},close:async()=>{}},
    {configure:async()=>{},close:async()=>{},execute:async()=>{throw new Error('must not invoke Agent')}});
  const headers={host:'127.0.0.1:3210'};
  try{
    s.documentId='bound-doc';await store.save(s);
    for(const view of ['selection','body','checks'])assert.equal((await app.inject({url:`/api/sessions/${s.id}/document-context?view=${view}`,headers})).statusCode,200);
    assert.deepEqual(calls.map(c=>c.name),['word_get_selection','word_read_content','word_check_document']);
    assert.deepEqual(calls[2].args,{document_id:'bound-doc'});
    assert.equal((await app.inject({url:`/api/sessions/${s.id}/document-context?view=delete`,headers})).statusCode,400);
    assert.equal(calls.length,3);
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});

test('workflow resource is loadable from application module',async()=>{
  const instructions=await documentWorkflow();
  assert.match(instructions,/实时 Word/);
  assert.match(instructions,/word_update_table_cells/);
});
