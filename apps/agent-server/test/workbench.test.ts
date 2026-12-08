import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {PiRuntime} from '../src/agent.js';
import {createApp} from '../src/app.js';
import {Store} from '../src/store.js';
import type {WordClient} from '../src/word-client.js';

const host={host:'127.0.0.1'};
const docx=Buffer.from('test download payload');
const requirements='一级标题为三号黑体。';
const schema={type:'object',properties:{document_id:{type:'string'}},required:['document_id']};

test('uploaded rules, audited edits and ordinary edits deliver only the run-owned file',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ycore-delivery-'));
  const store=new Store(root);
  const calls:Array<{name:string;args:Record<string,unknown>}>=[];
  const copies=new Map<string,string>();
  const word={
    close:async()=>{},
    data:async(name:string,args:Record<string,unknown>={})=>{
      calls.push({name,args});
      if(name==='workbench_read_requirements')return {text:requirements};
      if(name==='word_get_document_info')return {name:'校验论文.docx',path:null};
      if(name==='word_open_working_copy'){
        const target='copy-'+copies.size;
        copies.set(target,String(args.workspace));
        return {document_id:target};
      }
      if(name==='word_finish_working_copy'&&args.publish)await writeFile(join(copies.get(String(args.document_id))!,'result.docx'),docx);
      return {ok:true};
    },
    tools:async()=>[
      {name:'word_audit_format',inputSchema:schema,annotations:{readOnlyHint:true}},
      {name:'word_apply_format_plan',inputSchema:{...schema,properties:{...schema.properties,track_changes:{type:'boolean'}}}},
      {name:'word_replace_text',inputSchema:{...schema,properties:{...schema.properties,track_changes:{type:'boolean'}}}},
      {name:'word_save_document',inputSchema:schema},
      {name:'word_open_working_copy',inputSchema:schema},
    ],
    call:async(name:string,args:Record<string,unknown>)=>{
      calls.push({name,args});
      const data=name==='word_audit_format'?{ok:true,plan_ref:'plan',checked_count:3,change_count:1}:{ok:true,count:1,paragraphs:1};
      return {structuredContent:data,content:[{type:'text',text:JSON.stringify(data)}]};
    },
  };
  const agent=new PiRuntime(store,word as unknown as WordClient);
  const app=await createApp(store,word,agent);
  try{
    await store.write('models.json',{providers:{offline:{baseUrl:'http://127.0.0.1:9/v1',api:'openai-completions',models:[{id:'test',contextWindow:64000,maxTokens:3000}]}}});
    await store.write('settings.json',{provider:'offline',model:'test'});
    const runtime=await agent.modelConfiguration.models();
    await runtime.setRuntimeApiKey('offline','fixture-key');
    const stream=runtime.streamSimple.bind(runtime);
    const complete=runtime.completeSimple.bind(runtime);
    let turn=0,step=0;
    const mock=async(_url:unknown,init?:RequestInit)=>{
      const body=JSON.parse(String(init?.body));
      assert.ok(!body.tools?.some((item:any)=>['word_open_working_copy','word_save_document'].includes(item.function?.name)));
      if(!body.tools?.length)return new Response(
        'data: '+JSON.stringify({id:'title',object:'chat.completion.chunk',created:1,model:'test',choices:[{index:0,delta:{content:'会话'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',
        {headers:{'content-type':'text/event-stream'}});
      if(turn===0)assert.match(JSON.stringify(body.messages),new RegExp(requirements));
      const name=turn===0?(step===0?'word_audit_format':step===1?'word_apply_format_plan':''):step===0?'word_replace_text':'';
      const delta=name?{role:'assistant',tool_calls:[{index:0,id:'call'+turn+step,type:'function',function:{name,arguments:JSON.stringify({document_id:'copy-'+turn,...(name==='word_apply_format_plan'?{plan_ref:'plan'}:{})})}}]}:{role:'assistant',content:'已完成'};
      step++;
      if(!name){turn++;step=0}
      const chunk=(delta:object,finish_reason:string|null)=>'data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model:'test',choices:[{index:0,delta,finish_reason}]})+'\n\n';
      return new Response(chunk(delta,null)+chunk({},name?'tool_calls':'stop')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
    };
    runtime.streamSimple=(model,context,options)=>stream(model,context,{...options,fetch:mock as typeof fetch});
    runtime.completeSimple=(model,context,options)=>complete(model,context,{...options,fetch:mock as typeof fetch});
    for(const formatRequested of [true,false]){
      const session=(await app.inject({method:'POST',url:'/api/sessions',headers:host})).json();
      const rootUrl='/api/sessions/'+session.id;
      assert.equal((await app.inject({method:'PUT',url:rootUrl+'/document',headers:host,payload:{documentId:'source'}})).statusCode,200);
      if(formatRequested){
        const result=await app.inject({method:'PUT',url:rootUrl+'/requirements',headers:host,payload:{name:'样例.docx',encoded:'dGVzdA=='}});
        assert.equal(result.statusCode,200,result.body);
        assert.equal(result.json().name,'样例.docx');
      }
      const run=await app.inject({method:'POST',url:rootUrl+'/messages',headers:host,payload:{text:'请修改文档',editMode:'direct',fullAccess:true,formatRequested}});
      assert.equal(run.statusCode,200,run.body);
      const events=await app.inject({method:'GET',url:'/api/runs/'+run.json().runId+'/events',headers:host});
      assert.match(events.body,/run.completed/);
      const result=(await app.inject({method:'GET',url:rootUrl,headers:host})).json();
      assert.equal(result.documentId,'source');
      const download=result.messages.at(-1).download;
      assert.equal(download.id,run.json().runId);
      const delivery=await app.inject({method:'GET',url:rootUrl+'/downloads/'+download.id,headers:host});
      assert.equal(delivery.statusCode,200,delivery.body);
      assert.deepEqual(delivery.rawPayload,docx);
      assert.match(delivery.headers['content-disposition'] as string,/attachment/);
      assert.equal((await app.inject({method:'GET',url:rootUrl+'/downloads/nonexistent',headers:host})).statusCode,404);
    }
    assert.deepEqual(calls.filter(call=>call.name==='word_replace_text'||call.name==='word_apply_format_plan').map(call=>call.args.document_id),['copy-0','copy-1']);
    assert.equal(calls.find(call=>call.name==='word_audit_format')?.args.track_changes,false);
  }finally{await app.close();await rm(root,{recursive:true,force:true})}
});
