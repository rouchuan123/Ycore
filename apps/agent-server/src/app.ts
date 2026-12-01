import Fastify from 'fastify';
import {Store, type SessionRecord, type Settings} from './store.js';
import {Run} from './runs.js';

export interface AgentRuntime {
  execute(session:SessionRecord,text:string,run:Run):Promise<void>;
  configure(settings:Settings,apiKey?:string):Promise<void>;
  close():Promise<void>;
}
export interface Documents {
  data(name:string,args?:Record<string,unknown>):Promise<unknown>;
  close():Promise<void>;
}

export async function createApp(store:Store,word:Documents,agent:AgentRuntime){
  await store.init();
  // MCP ids are process-local. Never guess a new document from a stale name or path.
  for(const previous of await store.list()){
    let changed=false;
    if(previous.documentId){delete previous.documentId;changed=true}
    if(previous.lastRun?.status==='running'){
      previous.lastRun.status='interrupted';
      previous.lastRun.error='服务在任务结束前退出，可能已有文档修改；请检查 Word 并重新绑定文档。';changed=true;
    }
    if(changed)await store.save(previous);
  }
  const app=Fastify({logger:false,bodyLimit:256*1024});
  const runs=new Map<string,Run>();
  const active=new Map<string,string>();
  const tasks=new Set<Promise<void>>();
  const editing=new Set<string>();
  let configuring=false;
  let closing=false;
  app.addHook('onRequest',async(request,reply)=>{
    const host=request.headers.host;
    if(!host||!/^127\.0\.0\.1(?::\d+)?$/.test(host))return reply.code(403).send({error:{message:'仅允许本机访问'}});
    const origin=request.headers.origin;
    if((origin&&origin!==`http://${host}`)||request.headers['sec-fetch-site']==='cross-site')
      return reply.code(403).send({error:{message:'请求来源不受信任'}});
    if(closing)return reply.code(503).send({error:{message:'服务正在关闭'}});
  });
  app.setErrorHandler((error,request,reply)=>{
    const e=error as Error & {statusCode?:number};
    reply.code(e.statusCode??400).send({error:{message:e.message}});
  });
  const session=async(id:string)=>{
    const s=await store.get(id);return {...s,activeRun:active.get(id)};
  };
  const idle=(id:string)=>{if(active.has(id)||editing.has(id))throw new Error('会话正在执行或更新，请稍后重试')};
  const getRun=(id:string)=>{const run=runs.get(id);if(!run)throw new Error('任务不存在');return run};
  app.get('/api/status',async()=>({ready:true,...await store.settings(),platform:process.platform}));
  app.get('/api/sessions',async()=>({sessions:await store.list()}));
  app.post('/api/sessions',async()=>store.create());
  app.get<{Params:{id:string}}>('/api/sessions/:id',async request=>session(request.params.id));
  app.get('/api/documents',async()=>word.data('word_list_documents'));
  app.get<{Params:{id:string};Querystring:{view?:'selection'|'body'|'checks'}}>('/api/sessions/:id/document-context',{
    schema:{querystring:{type:'object',additionalProperties:false,properties:{view:{type:'string',enum:['selection','body','checks']}}}},
  },async request=>{
    const s=await store.get(request.params.id);
    if(!s.documentId)throw new Error('请先选择文档');
    const name={selection:'word_get_selection',body:'word_read_content',checks:'word_check_document'}[request.query.view??'selection'];
    return word.data(name,{document_id:s.documentId,...(request.query.view==='checks'?{}:{max_chars:10000})});
  });
  app.put<{Params:{id:string};Body:{documentId:string|null}}>('/api/sessions/:id/document',{
    schema:{body:{type:'object',required:['documentId'],additionalProperties:false,properties:{documentId:{anyOf:[{type:'string',minLength:1,maxLength:80},{type:'null'}]}}}},
  },async request=>{
    const id=request.params.id;idle(id);editing.add(id);
    try{
    const s=await store.get(id);const documentId=request.body.documentId;
    if(documentId){
      const info=await word.data('word_get_document_info',{document_id:documentId}) as {name:string;path:string|null};
      s.documentId=documentId;s.documentName=info.name;s.documentPath=info.path;
    }else{delete s.documentId;delete s.documentName;delete s.documentPath}
    await store.save(s);return s;
    }finally{editing.delete(id)}
  });
  app.put<{Body:Settings & {apiKey?:string}}>('/api/settings',{
    schema:{body:{type:'object',required:['provider','model'],additionalProperties:false,properties:{provider:{type:'string',minLength:1,maxLength:100},model:{type:'string',minLength:1,maxLength:200},apiKey:{type:'string',minLength:1,maxLength:8192},baseUrl:{type:'string',minLength:1,maxLength:2000}}}},
  },async request=>{
    if(active.size||configuring)throw new Error('请等待运行中的任务或设置更新结束');
    configuring=true;
    try{
    const {provider,model,apiKey,baseUrl}=request.body;
    await agent.configure({provider,model,baseUrl},apiKey);
    await store.write('settings.json',{provider,model,baseUrl});return {ok:true};
    }finally{configuring=false}
  });
  app.post<{Params:{id:string};Body:{text:string}}>('/api/sessions/:id/messages',{
    schema:{body:{type:'object',required:['text'],additionalProperties:false,properties:{text:{type:'string',minLength:1,maxLength:100000}}}},
  },async request=>{
    if(configuring)throw new Error('模型设置正在更新，请稍后重试');
    const id=request.params.id;idle(id);const s=await store.get(id);idle(id);
    if(configuring)throw new Error('模型设置正在更新，请稍后重试');
    const text=request.body.text.trim();if(!text)throw new Error('请输入消息');
    const run=new Run(id);runs.set(run.id,run);active.set(id,run.id);
    const task=(async()=>{
      try{
        s.messages.push({role:'user',content:text});
        s.lastRun={id:run.id,status:'running'};
        if(s.messages.length===1)s.title=text.slice(0,40);
        await store.save(s);run.emit('run.started');
        await agent.execute(s,text,run);
        s.lastRun={id:run.id,status:run.controller.signal.aborted?'stopped':'completed'};
        await store.save(s);
        run.finish(run.controller.signal.aborted?'run.stopped':'run.completed');
      }catch(error){
        const message=error instanceof Error?error.message:'任务失败';
        s.lastRun={id:run.id,status:run.controller.signal.aborted?'stopped':'failed',error:message};
        try{await store.save(s)}catch{/* Preserve the execution failure if storage also failed. */}
        run.finish(run.controller.signal.aborted?'run.stopped':'run.failed',message);
      }finally{active.delete(id)}
    })();
    tasks.add(task);void task.finally(()=>tasks.delete(task));
    // Bound retained task histories; active tasks are never evicted.
    for(const [key,value] of runs){if(runs.size<=100)break;if(value.terminal)runs.delete(key)}
    return {runId:run.id};
  });
  app.post<{Params:{id:string}}>('/api/runs/:id/stop',async request=>{getRun(request.params.id).stop();return {ok:true}});
  app.post<{Params:{id:string};Body:{approved:boolean}}>('/api/approvals/:id',{
    schema:{body:{type:'object',required:['approved'],additionalProperties:false,properties:{approved:{type:'boolean'}}}},
  },async request=>{
    for(const run of runs.values())if(run.decide(request.params.id,request.body.approved))return {ok:true};
    throw new Error('确认请求已失效');
  });
  app.get<{Params:{id:string}}>('/api/runs/:id/events',async(request,reply)=>{
    const run=getRun(request.params.id);
    const rawCursor=request.headers['last-event-id'];const cursor=Number(rawCursor??0);
    if(!Number.isSafeInteger(cursor)||cursor<0||cursor>run.events.length)throw new Error('事件游标无效');
    reply.hijack();reply.raw.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});
    const unsubscribe=run.subscribe(cursor,event=>{
      reply.raw.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
      if(['run.completed','run.failed','run.stopped'].includes(event.type))reply.raw.end();
    });
    if(run.terminal){unsubscribe();reply.raw.end();return}
    const heartbeat=setInterval(()=>reply.raw.write(': keepalive\n\n'),15000);
    reply.raw.on('close',()=>{clearInterval(heartbeat);unsubscribe()});
  });
  app.addHook('preClose',async()=>{
    closing=true;for(const run of runs.values())if(!run.terminal)run.stop();
  });
  app.addHook('onClose',async()=>{
    await Promise.allSettled(tasks);await agent.close();await word.close();
  });
  return app;
}
