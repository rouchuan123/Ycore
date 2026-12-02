import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {compatibleRequest} from '../src/model-compat.js';
import {PiRuntime} from '../src/agent.js';
import {Store} from '../src/store.js';
import {Run} from '../src/runs.js';
import type {WordClient} from '../src/word-client.js';

test('Mistral compatibility is endpoint-scoped and removes replay fields without mutating history',async()=>{
  const model:any={api:'openai-completions',baseUrl:'https://api.mistral.ai/v1',provider:'deepseek',reasoning:true};
  const payload={messages:[{role:'assistant',content:'answer',reasoning_content:'private thinking',reasoning_details:[],reasoning_opaque:'signature',tool_calls:[{id:'call'}]},{role:'user',content:'next'}]};
  const snapshot=structuredClone(payload);
  const request=compatibleRequest(model,{onPayload:p=>({...p as object,extraMarker:true})});
  const clean:any=await request.options.onPayload!(payload,request.model);
  assert.equal(request.model.compat?.requiresReasoningContentOnAssistantMessages,false);
  assert.equal(request.model.compat?.thinkingFormat,'openai');
  assert.equal(clean.extraMarker,true);
  assert.equal('reasoning_content' in clean.messages[0],false);
  assert.equal('reasoning_details' in clean.messages[0],false);
  assert.deepEqual(clean.messages[0].tool_calls,[{id:'call'}]);assert.deepEqual(payload,snapshot);
  for(const baseUrl of ['https://api.deepseek.com/v1','https://api.mistral.ai.example.com/v1']){
    const other={...model,baseUrl};const options={maxTokens:32};const untouched=compatibleRequest(other,options);
    assert.equal(untouched.model,other);assert.equal(untouched.options,options);
  }
});

test('actual PiRuntime handles Mistral reasoning, tool results and persisted follow-up under a deepseek connection name',async(t)=>{
  const oldBudget=process.env.YCORE_CONTEXT_BUDGET;process.env.YCORE_CONTEXT_BUDGET='1';
  t.after(()=>{if(oldBudget===undefined)delete process.env.YCORE_CONTEXT_BUDGET;else process.env.YCORE_CONTEXT_BUDGET=oldBudget});
  const root=await mkdtemp(join(tmpdir(),'ycore-mistral-history-'));const store=new Store(root);await store.init();
  // Reproduce an existing connection saved before the compatibility fix.
  await store.write('models.json',{providers:{deepseek:{baseUrl:'https://api.mistral.ai/v1',api:'openai-completions',models:[{id:'test-reasoner',reasoning:true,input:['text'],contextWindow:32768,maxTokens:4096,compat:{supportsStore:false,supportsReasoningEffort:false,maxTokensField:'max_tokens'}}]}}});
  await store.write('settings.json',{provider:'deepseek',model:'test-reasoner',mode:'custom',baseUrl:'https://api.mistral.ai/v1',api:'openai-completions'});
  let toolReads=0;
  const word={data:async()=>({name:'synthetic.docx'}),tools:async()=>[{name:'word_read_content',description:'Read the bound document',inputSchema:{type:'object',properties:{document_id:{type:'string'}},required:['document_id']},annotations:{readOnlyHint:true}}],call:async()=>{toolReads++;return {content:[{type:'text',text:'Synthetic document content'}]}}} as unknown as WordClient;
  const agent=new PiRuntime(store,word);const bodies:any[]=[];
  try{
    const runtime=await agent.modelConfiguration.models();await runtime.setRuntimeApiKey('deepseek','fake-test-key');
    const stream=runtime.streamSimple.bind(runtime);
    runtime.streamSimple=(model,context,options)=>stream(model,context,{...options,fetch:async(_url,init)=>{
      const body=JSON.parse(String(init?.body));bodies.push(body);
      for(const message of body.messages)if(message.role==='assistant')for(const field of ['reasoning_content','reasoning','reasoning_details','reasoning_opaque'])assert.equal(field in message,false,`unexpected ${field}`);
      assert.equal('thinking' in body,false);assert.equal('store' in body,false);
      const first=bodies.length===1;
      const delta=first?{role:'assistant',reasoning_content:'Read the synthetic document first.',tool_calls:[{index:0,id:'abc123DEF',type:'function',function:{name:'word_read_content',arguments:'{"document_id":"test-document"}'}}]}:{role:'assistant',reasoning_content:'The document has been read.',content:'Synthetic summary complete.'};
      const chunk=(delta:object,finish_reason:string|null)=>'data: '+JSON.stringify({id:'test',object:'chat.completion.chunk',created:1,model:model.id,choices:[{index:0,delta,finish_reason}]})+'\n\n';
      return new Response(chunk(delta,null)+chunk({},first?'tool_calls':'stop')+'data: [DONE]\n\n',{status:200,headers:{'content-type':'text/event-stream'}});
    }});
    const record=await store.create();record.documentId='test-document';
    await agent.execute(record,'Summarize the document',new Run(record.id));
    assert.equal(toolReads,1);assert.equal(bodies.length,2);assert.ok(record.piPath);
    assert.ok(bodies[1].messages.some((m:any)=>m.role==='tool'));
    const resumed=await store.get(record.id);
    await agent.execute(resumed,'Give a brief follow-up',new Run(record.id));
    assert.equal(bodies.length,3);assert.ok(bodies[2].messages.filter((m:any)=>m.role==='assistant').length>=2);
    assert.equal(resumed.messages.at(-1)?.content,'Synthetic summary complete.');
  }finally{await agent.close();await rm(root,{recursive:true,force:true})}
});
