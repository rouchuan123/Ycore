// Run the production pipe runtime with an isolated SQLite store and loopback model.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {createServer as httpServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtemp,rm,rename} from 'node:fs/promises';
import {resolve} from 'node:path';

const tempHome=await mkdtemp(resolve('tmp/word-recovery-'));
let root=resolve(tempHome,'旧位置','Word');
const session=randomUUID(), panel=randomUUID(), document=randomUUID();
const env={...process.env,YCORE_SMOKE:'1',YCORE_TEST_DATA:root,NO_PROXY:'127.0.0.1'};
const efforts=[],wireCounts=[];
const model=httpServer(async(req,res)=>{
  if(req.method==='GET'){res.end('{"data":[{"id":"YCoreFixture","effort":{"supported_levels":["none","low","high","max"],"default_level":"high"}}]}');return}
  let body='';for await(const part of req)body+=part;
  const messages=JSON.parse(body).messages;
  if(messages.at(-1).content==='Reply with OK only.'){
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const [delta,finish_reason] of [[{role:'assistant',content:'OK'},null],[{},'stop']]){
      res.write('data: '+JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:'YCoreFixture',choices:[{index:0,delta,finish_reason}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');return;
  }
  const previous=messages.filter(m=>m.role==='tool').length;
  const task=messages.filter(m=>m.role==='user').at(-1).content;
  const saving=JSON.stringify(task).includes('template');
  res.writeHead(200,{'content-type':'text/event-stream'});
  function delta(delta,finish_reason=null){
    res.write('data: '+JSON.stringify({id:'event',object:'chat.completion.chunk',created:1,model:'YCoreFixture',choices:[{index:0,delta,finish_reason}]})+'\n\n');
  }
  delta({role:'assistant'});
  if(JSON.stringify(task).includes('wirecheck')){
    efforts.push(JSON.parse(body).reasoning_effort);
    wireCounts.push(messages.filter(m=>m.role==='user').length);
    delta({content:'ok'});delta({},'stop');
  }else if(previous===0){
    const name=saving?'word_template':'word_selection';
    const args=saving?{action:'save',name:'Fixture',rules:{body:{size:12}}}:{};
    delta({tool_calls:[{index:0,id:'first',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
    delta({},'tool_calls');
  }else if(saving){
    delta({content:'stored'});delta({},'stop');
  }else{
    const ref=JSON.parse(messages.at(-1).content).ref;
    delta({tool_calls:[{index:0,id:'next',type:'function',function:{name:'word_edit',arguments:JSON.stringify({ref,action:'replace',text:'new'})}}]});
    delta({},'tool_calls');
  }
  res.end('data: [DONE]\n\n');
});
model.listen(0,'127.0.0.1');
await once(model,'listening');
let child,server,socket,lines;
async function connect(){
  const name='ycore-'+randomUUID().replaceAll('-','');
  server=createServer().listen('\\\\.\\pipe\\'+name);
  await once(server,'listening');
  child=spawn(process.execPath,['apps/agent-server/dist/word-runtime.js',name],{env,stdio:'inherit'});
  [socket]=await once(server,'connection');
  lines=createInterface({input:socket})[Symbol.asyncIterator]();
}
async function close(){
  if(child&&child.exitCode===null&&child.signalCode===null){
    const stopped=once(child,'exit');child.kill();await stopped;
  }
  socket?.destroy();server?.close();
}
function send(method,parameters={},doc=document){
  socket.write(JSON.stringify({method,parameters,panel,id:randomUUID(),document:doc})+'\n');
}
async function read(){
  const result=await lines.next();
  assert.ok(!result.done);
  return JSON.parse(result.value);
}
function start(text,id=session){
  const run=randomUUID();
  send('send',{session:id,run,title:'fixture',text,preferences:{control:true,auto:false,track:true},
    selection:{ref:'sel',start:0,end:3,text:'old',length:4}});
  return run;
}
const timer=setTimeout(()=>{child?.kill();throw Error('timeout')},45000);
try{
  await connect();
  send('init');
  assert.equal((await read()).data.current.model,'');
  const timings=[];
  for(let i=0;i<50;i++){
    const start=performance.now();
    send('history',{id:session});
    assert.match((await read()).error,/未找到/);
    timings.push(performance.now()-start);
  }
  timings.sort((a,b)=>a-b);
  console.log('Pipe + SQLite round trip, 50 runs, median / p95 ms',timings[24].toFixed(2),timings[47].toFixed(2));
  const draft={mode:'custom',provider:'fixture-word-pipe',api:'openai-completions',model:'YCoreFixture',
    baseUrl:'http://127.0.0.1:'+model.address().port+'/v1',apiKey:randomUUID()};
  for(const action of ['discover','test','save']){
    send('model',{action,body:draft});
    const response=await read();
    assert.ok(response.data,action);
    assert.ok(!JSON.stringify(response).includes(draft.apiKey));
  }
  send('model',{action:'catalog'});
  const catalog=await read();
  assert.ok(catalog.data.connections.some(c=>c.id===draft.provider));
  assert.ok(!JSON.stringify(catalog).includes(draft.apiKey));
  send('model',{action:'select',body:{provider:draft.provider,model:'unknown'}});
  assert.ok((await read()).error);
  send('select',{provider:draft.provider,model:draft.model});
  assert.ok((await read()).data.ok);
  send('init');
  const configured=await read();
  assert.equal(configured.data.current.model,draft.model);
  assert.ok(!JSON.stringify(configured).includes(draft.apiKey));
  console.log('First launch, custom model discovery, connection test, save and config readback OK');
  send('efforts');
  const actual=(await read()).data;
  assert.deepEqual(actual.levels,['off','low','high','max']);
  assert.equal(actual.defaultLevel,'high');
  const wire=randomUUID();
  for(const level of ['','max','off','low']){
    if(level==='off'){
      await close();
      const {DatabaseSync}=await import('node:sqlite');
      const db=new DatabaseSync(resolve(root,'word.sqlite'));
      const old=db.prepare('SELECT path FROM private_chats WHERE id=?').get(wire);
      assert.ok(old.path.endsWith('.jsonl'));
      db.prepare('UPDATE private_chats SET path=? WHERE id=?').run(resolve(root,'sessions',old.path),wire);
      db.close();
      env.YCORE_SMOKE='0';
      env.LOCALAPPDATA=resolve(tempHome,'unrelated');
      env.YCORE_WORD_HOME=resolve(tempHome,'新安装 位置');
      await rename(resolve(tempHome,'旧位置'),env.YCORE_WORD_HOME);
      root=resolve(env.YCORE_WORD_HOME,'Word');
      await connect();
      send('init');
      assert.equal((await read()).data.current.model,draft.model);
    }
    send('send',{session:wire,run:randomUUID(),title:'wirecheck',text:'wirecheck',preferences:{control:false,level}});
    for(;;){
      const m=await read();
      assert.ok(!m.error,m.error);
      if(m.data?.type==='end'){assert.ok(!m.data.error,m.data.error);break}
    }
  }
  assert.deepEqual(wireCounts,[1,2,3,4]);
  console.log('Relocated legacy absolute session resumed with prior turns and saved credentials');
  assert.deepEqual(efforts,['high','max','none','low']);
  console.log('Provider discovery + restored session effort request fields OK');
  send('deleteHistory',{id:wire},randomUUID());
  assert.match((await read()).error,/未找到/);
  send('history',{id:wire});
  assert.equal((await read()).data.length,8);
  send('deleteHistory',{id:wire});
  assert.equal((await read()).data.partial,false);
  send('history',{id:wire});
  assert.match((await read()).error,/未找到/);
  console.log('Document-scoped chat deletion OK');
  async function auth(action,body){
    send('model',{action,body});
    const result=await read();
    assert.ok(result.data,action);
    return result.data;
  }
  let login=await auth('login',{provider:'openai-codex',type:'oauth'});
  const id=login.id;
  async function waitFor(predicate){
    for(let i=0;i<50;i++){
      login=await auth('loginState',{id});
      if(predicate(login))return;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error('Missing expected login state');
  }
  await waitFor(state=>state.prompt?.type==='select');
  const browser=login.prompt.options.find(option=>option.label.startsWith('Browser'));
  assert.ok(browser);
  await auth('answer',{id,promptId:login.prompt.id,value:browser.id});
  await waitFor(state=>state.events.some(event=>event.type==='auth_url'));
  const link=new URL(login.events.find(event=>event.type==='auth_url').url);
  assert.equal(link.protocol,'https:');
  assert.equal(link.hostname,'auth.openai.com');
  await auth('cancel',{id});
  await waitFor(state=>state.status==='cancelled');
  assert.equal(login.events.length,0);
  console.log('Real pi OAuth browser prompt, authorization URL and cancellation via Word pipe OK');
  start('replace selection');
  for(;;){
    const m=await read();
    if(m.data?.type==='approve')send('decide',{approved:true,id:m.data.approval.id});
    if(m.operation){assert.equal(m.operation,'edit');break}
    assert.notEqual(m.data?.type,'end');
  }
  await close();
  await connect();
  send('history',{id:session});
  const restored=(await read()).data;
  assert.match(restored.at(-1).error,/不会自动重试/);
  send('history',{id:session},randomUUID());
  assert.match((await read()).error,/未找到/);
  console.log('Interrupted edit restored without replay, foreign document blocked');
  const cancelled=randomUUID();
  const run=start('replace selection',cancelled);
  for(;;){
    const m=await read();
    assert.ok(!m.operation);
    if(m.data?.type==='approve')send('stop',{run});
    if(m.data?.type==='end'){assert.match(m.data.error,/已停止/);break}
  }
  send('history',{id:cancelled});
  assert.match((await read()).data.at(-1).error,/已停止/);
  console.log('Stop during approval prevents writes and persists terminal state');
  start('template',randomUUID());
  let approved=false;
  for(;;){
    const m=await read();
    if(m.operation){
      assert.equal(m.operation,'audit');
      socket.write(JSON.stringify({panel,toolId:m.toolId,result:{differences:{body:1}}})+'\n');
    }
    if(m.data?.type==='approve'){approved=true;send('decide',{approved:true,id:m.data.approval.id})}
    if(m.data?.type==='end'){assert.ok(!m.data.error);break}
  }
  assert.ok(approved);
  const temporary=randomUUID().replaceAll('-','');
  const saved=Buffer.alloc(32,1).toString('base64');
  const other=Buffer.alloc(32,2).toString('base64');
  const chat=randomUUID();
  send('send',{session:chat,run:randomUUID(),text:'template',title:'temp',preferences:{control:true,auto:false,track:true}},temporary);
  for(;;){
    const m=await read();
    if(m.operation)socket.write(JSON.stringify({panel,toolId:m.toolId,result:{differences:{body:1}}})+'\n');
    if(m.data?.type==='approve')send('stop',{run:m.data.run});
    if(m.data?.type==='end')break;
  }
  for(const [key,count] of [[saved,1],[other,0],[temporary,0],[saved,1]]){
    socket.write(JSON.stringify({method:'init',panel,id:randomUUID(),parameters:{},document:key,temporary,firstSaved:saved})+'\n');
    const result=await read();
    assert.equal(result.data.sessions.filter(s=>s.id===chat).length,count);
  }
  console.log('First save migrates history, Save As remains isolated');
  send('model',{action:'remove',body:{provider:draft.provider}});
  assert.ok((await read()).data.ok);
  send('init');
  assert.equal((await read()).data.current.provider,'');
  console.log('Local model catalog, selection, invalid model rejection and deletion OK');
  await close();
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(resolve(root,'word.sqlite'),{readOnly:true});
  assert.equal(db.prepare('SELECT * FROM private_chats WHERE id=?').get(wire),undefined);
  assert.equal(JSON.parse(db.prepare("SELECT rules FROM templates WHERE name='Fixture'").get().rules).body.size,12);
  db.close();
  console.log('Template audit, approval and durable SQLite storage OK');
}finally{
  clearTimeout(timer);await close();model.closeAllConnections();model.close();
  await rm(tempHome,{recursive:true,force:true,maxRetries:3});
}
