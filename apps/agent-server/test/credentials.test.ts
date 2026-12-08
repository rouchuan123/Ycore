import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Store} from '../src/store.js';
import {Credentials} from '../src/credentials.js';

test('Windows credentials survive restart without plaintext on disk',{skip:process.platform!=='win32'},async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-credentials-'));
  try{
    const store=new Store(root);await store.init();const vault=new Credentials(store);
    const sample='test-only-key-for-dpapi-验证';
    await vault.set('test-provider',sample);
    assert.equal((await readFile(join(root,'credentials.json'),'utf8')).includes(sample),false);
    assert.deepEqual(await new Credentials(new Store(root)).read('test-provider'),{type:'api_key',key:sample});
  }finally{await rm(root,{recursive:true,force:true})}
});
