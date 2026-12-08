import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp,type AgentRuntime} from '../src/app.js';
import {Store} from '../src/store.js';

test('document binding excludes messages until persisted; shutdown declines approval',{timeout:10000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-api-races-'));
  let releaseInfo!:()=>void;const infoGate=new Promise<void>(resolve=>{releaseInfo=resolve});
  let enteredInfo!:()=>void;const entered=new Promise<void>(resolve=>{enteredInfo=resolve});
  let enteredApproval!:()=>void;const waiting=new Promise<void>(resolve=>{enteredApproval=resolve});
  let approved:boolean|undefined;
  const app=await createApp(new Store(root),{data:async()=>{enteredInfo();await infoGate;return {name:'test',path:null}},close:async()=>{}},
    {configure:async()=>{},close:async()=>{},execute:async(s,text,run)=>{enteredApproval();approved=await run.approve('word_replace_text',{})}});
  const headers={host:'127.0.0.1:3210'};
  try{
    const session=(await app.inject({method:'POST',url:'/api/sessions',headers,payload:{}})).json();
    const binding=app.inject({method:'PUT',url:`/api/sessions/${session.id}/document`,headers,payload:{documentId:'doc'}}).then(r=>r);
    await entered;
    const rejected=await app.inject({method:'POST',url:`/api/sessions/${session.id}/messages`,headers,payload:{text:'work'}});
    assert.equal(rejected.statusCode,400);
    assert.equal((await app.inject({method:'DELETE',url:`/api/sessions/${session.id}`,headers})).statusCode,400);
    releaseInfo();assert.equal((await binding).statusCode,200);
    await app.inject({method:'POST',url:`/api/sessions/${session.id}/messages`,headers,payload:{text:'work'}});
    await waiting;
    assert.equal((await app.inject({method:'DELETE',url:`/api/sessions/${session.id}`,headers})).statusCode,400);
    await app.close();assert.equal(approved,false);
  }finally{releaseInfo();await app.close();await rm(root,{recursive:true,force:true})}
});

test('HTTP binds a document, streams a confirmed task, and rejects cross-origin access',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-api-'));
  let executed=false;
  const agent:AgentRuntime={configure:async()=>{},close:async()=>{},execute:async(session,text,run)=>{
    assert.equal(session.documentId,'doc-test');
    if(await run.approve('word_replace_text',{expected_text:'old',text:'new'})){
      run.emit('tool.started',{name:'word_replace_text',toolCallId:'edit'});
      run.emit('tool.completed',{name:'word_replace_text',toolCallId:'edit'});
      executed=true;
    }
    run.emit('assistant.delta',{text:'done'});session.messages.push({role:'assistant',content:'done'});
  }};
  const app=await createApp(new Store(root),{data:async()=>({name:'test.docx',path:null}),close:async()=>{}},agent);
  const headers={host:'127.0.0.1:3210'};
  try{
    const denied=await app.inject({method:'POST',url:'/api/sessions',headers:{...headers,origin:'https://untrusted.test'},payload:{}});
    assert.equal(denied.statusCode,403);
    const badHost=await app.inject({url:'/api/status',headers:{host:'attacker.test'}});assert.equal(badHost.statusCode,403);
    const created=await app.inject({method:'POST',url:'/api/sessions',headers,payload:{}});
    const session=created.json();assert.equal(created.statusCode,200);
    assert.equal((await app.inject({method:'PUT',url:`/api/sessions/${session.id}/document`,headers,payload:{documentId:'doc-test'}})).statusCode,200);
    const started=await app.inject({method:'POST',url:`/api/sessions/${session.id}/messages`,headers,payload:{text:'edit'}});
    const {runId,startedAt}=started.json();assert.ok(runId);assert.ok(Number.isFinite(startedAt));
    // Observe SSE using a real HTTP connection because approval keeps the stream open.
    const address=await app.listen({host:'127.0.0.1',port:0});
    const response=await fetch(`${address}/api/runs/${runId}/events`);
    const reader=response.body!.getReader();let received='';let approvalId:string|undefined;
    while(!approvalId){
      const {value,done}=await reader.read();assert.equal(done,false);received+=new TextDecoder().decode(value);
      for(const line of received.slice(0,received.lastIndexOf('\n')+1).split('\n'))if(line.startsWith('data: ')){
        const event=JSON.parse(line.slice(6));if(event.type==='approval.requested')approvalId=event.data.id;
      }
    }
    assert.equal(executed,false);
    const other=(await app.inject({method:'POST',url:'/api/sessions',headers,payload:{}})).json();
    const listed=(await app.inject({url:'/api/sessions',headers})).json().sessions;
    assert.equal(listed.find((item:typeof session)=>item.id===session.id).activeRun,runId);
    assert.equal(listed.find((item:typeof session)=>item.id===other.id).activeRun,undefined);
    assert.equal((await app.inject({url:'/api/sessions/'+other.id,headers})).statusCode,200);
    const approval=await app.inject({method:'POST',url:`/api/approvals/${approvalId}`,headers,payload:{approved:true}});
    assert.equal(approval.statusCode,200);
    while(true){const {value,done}=await reader.read();if(done)break;received+=new TextDecoder().decode(value)}
    assert.equal(executed,true);assert.match(received,/run.completed/);
    const restored=(await app.inject({url:`/api/sessions/${session.id}`,headers})).json();
    assert.deepEqual(restored.messages,[{role:'user',content:'edit'},{role:'assistant',content:'done'}]);
    assert.equal(restored.activeRun,undefined);
    assert.equal(restored.lastRun.startedAt,startedAt);
    assert.equal(restored.lastRun.status,'completed');
    assert.equal(restored.lastRun.toolCalls,1);
    assert.ok(restored.lastRun.durationMs>=0);
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
