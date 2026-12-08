import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {ModelConfiguration,CHATGPT_PROVIDER} from '../src/model-config.js';
import {Store,type Settings} from '../src/store.js';
import {Credentials} from '../src/credentials.js';
import {createApp} from '../src/app.js';

test('custom discovery and real pi probe use unsaved drafts, validate responses and preserve saved choices',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-model-test-'));const store=new Store(root);await store.init();
  const service=new ModelConfiguration(store);let auth='';let requestBody:any;let fail=false;
  const server=createServer(async(req,res)=>{
    auth=String(req.headers.authorization??req.headers['x-api-key']);
    if(req.url?.startsWith('/v1/models')){
      if(fail){res.writeHead(401).end('secret-must-not-appear');return}
      res.setHeader('Content-Type','application/json');
      if(req.headers['anthropic-version']){
        res.end(JSON.stringify(req.url.includes('after_id')?{data:[{id:'second'}],has_more:false}:{data:[{id:'first'}],has_more:true,last_id:'first'}));return;
      }
      res.end(JSON.stringify({data:[{id:'test-model',name:'Test Model',max_context_length:64000,capabilities:{completion_chat:true,function_calling:true,vision:true}},{id:'other-model',context_length:32000,max_output_tokens:4096},{id:'embedding',capabilities:{completion_chat:false}},{}]}));return;
    }
    if(req.url==='/v1/chat/completions'){
      let body='';for await(const chunk of req)body+=chunk;requestBody=JSON.parse(body);
      if(fail){res.writeHead(401,{'Content-Type':'application/json'}).end(JSON.stringify({error:{message:'secret-must-not-appear'}}));return}
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.write('data: '+JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:'test-model',choices:[{index:0,delta:{role:'assistant',content:'OK'},finish_reason:null}]})+'\n\n');
      res.write('data: '+JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:'test-model',choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');res.end('data: [DONE]\n\n');return;
    }
    res.writeHead(404).end();
  });server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=(server.address() as {port:number}).port;
  const settings:Settings={provider:'ycore-test-custom',model:'test-model',mode:'custom',baseUrl:`http://127.0.0.1:${port}/v1`,api:'openai-completions',contextWindow:16000,maxTokens:1000};
  try{
    await store.write('settings.json',{provider:'previous',model:'keep'});
    const result=await service.discover(settings,'test-secret');assert.equal(result.models.length,2);assert.equal(auth,'Bearer test-secret');
    const paged=await service.discover({...settings,api:'anthropic-messages'},'test-secret');assert.deepEqual(paged.models.map(m=>m.id),['first','second']);assert.equal(auth,'test-secret');
    const connection=await service.testConnection({...settings,model:''},'test-secret');assert.equal(connection.ok,true);assert.equal('modelCount' in connection?connection.modelCount:0,2);assert.equal(requestBody,undefined);
    const probe=await service.probeModel(settings,'test-secret');assert.equal(probe.ok,true);assert.equal(auth,'Bearer test-secret');
    assert.equal(requestBody.model,'test-model');assert.equal(requestBody.messages.at(-1).content,'Reply with OK only.');assert.equal(requestBody.tools,undefined);
    assert.deepEqual(await store.settings(),{provider:'previous',model:'keep'});assert.deepEqual(await store.read('models.json',{}),{});
    fail=true;
    await assert.rejects(service.discover(settings,'test-secret'),/HTTP 401/);
    await assert.rejects(service.probeModel(settings,'test-secret'),error=>!String(error).includes('secret-must-not-appear')&&String(error).includes('调用失败'));
    await assert.rejects(service.discover({...settings,provider:CHATGPT_PROVIDER},'test-secret'),/独立名称/);
    await assert.rejects(service.startLogin('anthropic','oauth'),/仅开放 ChatGPT/);
    await assert.rejects(service.startLogin(CHATGPT_PROVIDER,'api_key'),/仅开放 ChatGPT/);
    await assert.rejects(service.configure({provider:CHATGPT_PROVIDER,model:'test',mode:'catalog'},'api-key'),/仅支持 OAuth/);
    if(process.platform==='win32'){
      fail=false;await service.configure(settings,'saved-test-secret');
      await service.configure({...settings,model:'other-model'});
      await assert.rejects(service.configure({...settings,model:'not-in-catalog'}),/不在供应商目录/);
      const raw=await store.read<any>('models.json',{});const saved=raw.providers[settings.provider].models.find((m:any)=>m.id==='test-model');assert.equal(saved.contextWindow,64000);assert.equal(saved.maxTokens,16384);assert.deepEqual(saved.input,['text','image']);
      const restored=new ModelConfiguration(store);
      try{
        const catalog=await restored.catalog();assert.equal(catalog.chatgpt.id,CHATGPT_PROVIDER);assert.equal('providers' in catalog,false);
        assert.deepEqual(catalog.connections[0].models.map(m=>m.id).sort(),['other-model','test-model']);
        assert.equal((await restored.probeModel(settings)).ok,true);assert.equal(auth,'Bearer saved-test-secret');
      }finally{await restored.close()}
      assert.equal((await readFile(join(root,'credentials.json'),'utf8')).includes('saved-test-secret'),false);
      const second={...settings,provider:'second-provider',model:'other-model'};
      await service.configure(second,'second-secret');
      fail=true;
      assert.equal((await service.select(settings.provider,'other-model')).model,'other-model');
      assert.equal((await service.select(second.provider,'test-model')).provider,second.provider);
      await store.write('settings.json',await service.select(settings.provider,'test-model'));
      await service.deleteConnection(settings.provider);
      assert.deepEqual(await store.settings(),{provider:'',model:''});
      assert.deepEqual((await service.catalog()).connections.map(connection=>connection.id),[second.provider]);
      assert.equal(await new Credentials(store).read(settings.provider),undefined);
      assert.equal((await service.select(second.provider,'test-model')).model,'test-model');
    }
  }finally{await service.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(root,{recursive:true,force:true})}
});

test('ChatGPT login bridges prompt steps, cancels callback-raced prompts and persists refreshed OAuth credentials',{skip:process.platform!=='win32'},async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-login-test-'));const store=new Store(root);await store.init();const service=new ModelConfiguration(store);
  try{
    const runtime=await service.models();const original=runtime.getProvider(CHATGPT_PROVIDER)!;
    let cancelOnly=false;let promptSignal:AbortController;
    runtime.registerNativeProvider({...original,auth:{oauth:{name:'Test ChatGPT',isSubscription:true,
      async login(interaction){
        interaction.notify({type:'device_code',userCode:'TEST-CODE',verificationUri:'https://example.com/authorize'});
        promptSignal=new AbortController();
        try{await interaction.prompt({type:'manual_code',message:'callback or code',signal:promptSignal.signal})}catch{interaction.signal.throwIfAborted()}
        if(cancelOnly)throw new Error('cancelled');
        const value=await interaction.prompt({type:'select',message:'select account',options:[{id:'account',label:'Test'}]});assert.equal(value,'account');
        return {type:'oauth',refresh:'fake-refresh',access:'fake-access',expires:Date.now()+3600000};
      },
      async refresh(c){return {...c,access:'fake-rotated',expires:Date.now()+3600000}},
      async toAuth(c){return {apiKey:c.access}},
    }}});
    const first=await service.startLogin(CHATGPT_PROVIDER,'oauth');assert.ok(first);
    await assert.rejects(service.startLogin(CHATGPT_PROVIDER,'oauth'),/已有登录/);
    const waitFor=async(check:()=>boolean)=>{for(let i=0;i<500;i++){if(check())return;await new Promise(r=>setTimeout(r,20))}assert.fail('login did not reach expected state')};
    await waitFor(()=>service.loginState(first!.id)?.prompt?.type==='manual_code');
    const stalePrompt=service.loginState(first!.id)!.prompt!.id;promptSignal!.abort();
    await waitFor(()=>service.loginState(first!.id)?.prompt?.type==='select');
    assert.throws(()=>service.answerLogin(first!.id,stalePrompt,'ignored'),/步骤已结束/);
    assert.throws(()=>service.answerLogin(first!.id,service.loginState(first!.id)!.prompt!.id,'invalid'),/有效选项/);
    service.answerLogin(first!.id,service.loginState(first!.id)!.prompt!.id,'account');
    await waitFor(()=>!service.busy);assert.equal(service.loginState(first!.id)?.status,'completed');
    assert.equal(JSON.stringify(service.loginState()).includes('fake-access'),false);
    const vault=new Credentials(store);assert.equal((await vault.read(CHATGPT_PROVIDER))?.type,'oauth');
    await vault.modify(CHATGPT_PROVIDER,async current=>({...current as any,expires:0}));
    const auth=await runtime.getAuth(CHATGPT_PROVIDER);assert.equal(auth?.auth.apiKey,'fake-rotated');
    assert.equal((await vault.read(CHATGPT_PROVIDER) as any).access,'fake-rotated');
    assert.equal((await readFile(join(root,'credentials.json'),'utf8')).includes('fake-rotated'),false);
    cancelOnly=true;const next=await service.startLogin(CHATGPT_PROVIDER,'oauth');await waitFor(()=>!!service.loginState(next!.id)?.prompt);
    service.cancelLogin(next!.id);await waitFor(()=>!service.busy);assert.equal(service.loginState(next!.id)?.status,'cancelled');
    await store.write('settings.json',{provider:CHATGPT_PROVIDER,model:'test',mode:'catalog'});
    await service.deleteConnection(CHATGPT_PROVIDER);
    assert.equal(await vault.read(CHATGPT_PROVIDER),undefined);
    assert.deepEqual(await store.settings(),{provider:'',model:''});
  }finally{await service.close();await rm(root,{recursive:true,force:true})}
});

test('model APIs restrict OAuth to ChatGPT and block task/config changes while login is pending',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-model-api-'));const store=new Store(root);const service=new ModelConfiguration(store);
  const app=await createApp(store,{data:async()=>({}),close:async()=>{}},{modelConfiguration:service,configure:async()=>{},execute:async()=>{},close:()=>service.close()});
  const headers={host:'127.0.0.1:3210'};
  try{
    for(const payload of [{provider:'anthropic',type:'oauth'},{provider:CHATGPT_PROVIDER,type:'api_key'}])assert.equal((await app.inject({method:'POST',url:'/api/auth/login',headers,payload})).statusCode,400);
    const session=(await app.inject({method:'POST',url:'/api/sessions',headers,payload:{}})).json();
    Object.defineProperty(service,'busy',{get:()=>true});
    assert.equal((await app.inject({method:'POST',url:`/api/sessions/${session.id}/messages`,headers,payload:{text:'work'}})).statusCode,400);
    assert.equal((await app.inject({method:'PUT',url:'/api/settings',headers,payload:{provider:CHATGPT_PROVIDER,model:'test'}})).statusCode,400);
    assert.equal((await app.inject({method:'POST',url:'/api/models/discover',headers:{...headers,origin:'https://example.com'},payload:{provider:'test',baseUrl:'http://localhost/v1'}})).statusCode,403);
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
