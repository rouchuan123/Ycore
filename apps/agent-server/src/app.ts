import {open} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import Fastify from 'fastify';
import {Store, type SessionRecord, type Settings} from './store.js';
import {Run} from './runs.js';
import type {ModelConfiguration} from './model-config.js';
import {cleanSessionTitle} from './session-title.js';
import {ContextStore} from './context-store.js';
import {contextFlags} from './long-context.js';

export interface AgentRuntime {
  modelConfiguration?:ModelConfiguration;
  execute(session:SessionRecord,text:string,run:Run):Promise<void>;
  configure(settings:Settings,apiKey?:string):Promise<void>;
  close():Promise<void>;
  summarizeTitle?(session:SessionRecord,signal:AbortSignal,run?:Run):Promise<string|undefined>;
}
export interface Documents {
  data(name:string,args?:Record<string,unknown>):Promise<unknown>;
  close():Promise<void>;
}

export async function createApp(store:Store,word:Documents,agent:AgentRuntime){
  await store.init();
  const contextStore=new ContextStore(store.root);
  await contextStore.recover();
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
  app.get('/api/health',async()=>({ok:true,context:contextFlags()}));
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
  app.setErrorHandler((error,_request,reply)=>{
    const e=error as Error & {statusCode?:number};
    reply.code(e.statusCode??400).send({error:{message:e.message}});
  });
  const sessionView=(s:SessionRecord)=>{
    const activeRun=active.get(s.id);
    return {...s,activeRun:activeRun&&!runs.get(activeRun)?.terminal?activeRun:undefined};
  };
  const session=async(id:string)=>sessionView(await store.get(id));
  const idle=(id:string)=>{if(active.has(id)||editing.has(id))throw new Error('会话正在执行或更新，请稍后重试')};
  const getRun=(id:string)=>{const run=runs.get(id);if(!run)throw new Error('任务不存在');return run};
  app.get<{Params:{id:string}}>('/api/runs/:id/metrics',async request=>runs.get(request.params.id)?.metrics??contextStore.findMetrics(request.params.id));
  app.get<{Params:{id:string}}>('/api/sessions/:id/context-state',async request=>{
    const s=await store.get(request.params.id);if(!s.lastRun)return {metrics:null,task:null};
    const metrics=await contextStore.read(s.id,s.lastRun.id,'metrics').catch(()=>null);
    const task=await contextStore.read(s.id,s.lastRun.id,'task').catch(()=>null);
    const coverage=await contextStore.read(s.id,s.lastRun.id,'coverage').catch(()=>null);
    return {metrics,task:task?{...task,coverage}:null};
  });
  const models=()=>{if(!agent.modelConfiguration)throw new Error('模型配置服务不可用');return agent.modelConfiguration};
  const configurationBusy=()=>configuring||!!agent.modelConfiguration?.busy;
  const updateModels=async<T>(operation:()=>Promise<T>)=>{
    if(active.size||configurationBusy())throw new Error('请等待运行中的任务、登录或设置更新结束');
    configuring=true;try{return await operation()}finally{configuring=false}
  };
  const providerSchema={type:'string',minLength:1,maxLength:100};
  const connectionProperties={provider:providerSchema,model:{type:'string',maxLength:200},apiKey:{type:'string',minLength:1,maxLength:8192},baseUrl:{type:'string',minLength:1,maxLength:2000},mode:{type:'string',enum:['catalog','custom']},api:{type:'string',enum:['openai-completions','openai-responses','anthropic-messages']},contextWindow:{type:'integer',minimum:1024,maximum:10000000},maxTokens:{type:'integer',minimum:1,maximum:1000000}};
  app.post<{Body:{provider:string;model:string}}>('/api/models/select',{
    schema:{body:{type:'object',required:['provider','model'],additionalProperties:false,
      properties:{provider:providerSchema,model:{type:'string',minLength:1,maxLength:200}}}},
  },async request=>updateModels(async()=>{
    const settings=await models().select(request.body.provider,request.body.model);
    await store.write('settings.json',settings);
    return {ok:true};
  }));
  app.delete<{Params:{provider:string}}>('/api/models/connections/:provider',{
    schema:{params:{type:'object',required:['provider'],properties:{provider:providerSchema}}},
  },async request=>updateModels(async()=>{
    await models().deleteConnection(request.params.provider);
    return {ok:true};
  }));
  app.post<{Body:Settings&{apiKey?:string}}>('/api/models/discover',{
    schema:{body:{type:'object',required:['provider','baseUrl'],additionalProperties:false,properties:connectionProperties}},
  },async request=>updateModels(()=>models().discover(request.body,request.body.apiKey)));
  app.post<{Body:Settings&{apiKey?:string}}>('/api/models/test',{
    schema:{body:{type:'object',required:['provider','mode'],additionalProperties:false,properties:connectionProperties}},
  },async request=>updateModels(()=>models().testConnection(request.body,request.body.apiKey)));
  app.get('/api/models',async()=>models().catalog());
  app.get('/api/auth/login',async()=>models().loginState());
  app.post<{Body:{provider:string;type:'api_key'|'oauth'}}>('/api/auth/login',{
    schema:{body:{type:'object',required:['provider','type'],additionalProperties:false,properties:{provider:{type:'string',const:'openai-codex'},type:{type:'string',const:'oauth'}}}},
  },async request=>updateModels(()=>models().startLogin(request.body.provider,request.body.type)));
  app.get<{Params:{id:string}}>('/api/auth/login/:id',async request=>models().loginState(request.params.id));
  app.post<{Params:{id:string};Body:{promptId:string;value:string}}>('/api/auth/login/:id/answer',{
    schema:{body:{type:'object',required:['promptId','value'],additionalProperties:false,properties:{promptId:{type:'string',maxLength:80},value:{type:'string',minLength:1,maxLength:16384}}}},
  },async request=>models().answerLogin(request.params.id,request.body.promptId,request.body.value));
  app.post<{Params:{id:string}}>('/api/auth/login/:id/cancel',async request=>models().cancelLogin(request.params.id));
  app.post<{Body:{provider:string}}>('/api/auth/logout',{
    schema:{body:{type:'object',required:['provider'],additionalProperties:false,properties:{provider:providerSchema}}},
  },async request=>updateModels(async()=>{await models().logout(request.body.provider);return {ok:true}}));
  app.post<{Body:{provider:string}}>('/api/models/refresh',{
    schema:{body:{type:'object',required:['provider'],additionalProperties:false,properties:{provider:providerSchema}}},
  },async request=>updateModels(()=>models().refresh(request.body.provider)));
  app.get('/api/status',async()=>({ready:true,...await store.settings(),platform:process.platform}));
  app.get('/api/sessions',async()=>({sessions:(await store.list()).map(sessionView)}));
  app.post('/api/sessions',async()=>store.create());
  app.get<{Params:{id:string}}>('/api/sessions/:id',async request=>session(request.params.id));
  app.delete<{Params:{id:string}}>('/api/sessions/:id',async request=>{
    const id=request.params.id;idle(id);editing.add(id);
    try{
      await store.delete(id);
      for(const [key,run] of runs)if(run.sessionId===id)runs.delete(key);
      return {ok:true};
    }finally{editing.delete(id)}
  });
  app.put<{Params:{id:string};Body:{name:string;encoded:string}}>('/api/sessions/:id/requirements',{
    bodyLimit:6*1024*1024,
    schema:{body:{type:'object',required:['name','encoded'],additionalProperties:false,
      properties:{name:{type:'string',minLength:1,maxLength:255},encoded:{type:'string',minLength:1,maxLength:5592408}}}},
  },async request=>{
    const {id}=request.params;idle(id);editing.add(id);
    try{
      const s=await store.get(id);
      const name=request.body.name.normalize('NFC');
      const kind=name.match(/\.(docx|txt|md)$/i)?.[1].toLowerCase();
      if(!kind||/[\\/\x00-\x1f]/.test(name))throw new Error('请选择 DOCX、TXT 或 Markdown 排版要求文件');
      const extracted=await word.data('workbench_read_requirements',{kind,encoded:request.body.encoded}) as {text:string};
      if(!extracted.text?.trim())throw new Error('排版要求文件没有可读取的文字');
      const previous=s.requirements;
      const requirements={id:randomUUID(),name};
      await contextStore.putRequirements(id,requirements.id,extracted.text);
      try{s.requirements=requirements;await store.save(s)}
      catch(error){await contextStore.removeRequirements(id,requirements.id);throw error}
      if(previous)await contextStore.removeRequirements(id,previous.id).catch(()=>{});
      return requirements;
    }finally{editing.delete(id)}
  });
  app.delete<{Params:{id:string}}>('/api/sessions/:id/requirements',async request=>{
    const {id}=request.params;idle(id);editing.add(id);
    try{
      const s=await store.get(id),previous=s.requirements;
      if(previous){
        delete s.requirements;await store.save(s);
        await contextStore.removeRequirements(id,previous.id).catch(()=>{});
      }
      return {ok:true};
    }finally{editing.delete(id)}
  });
  app.get<{Params:{id:string;artifactId:string}}>('/api/sessions/:id/downloads/:artifactId',async(request,reply)=>{
    const {id,artifactId}=request.params;
    const s=await store.get(id);
    const artifact=s.messages.find(m=>m.role==='assistant'&&m.download?.id===artifactId)?.download;
    if(!artifact)return reply.code(404).send({error:{message:'下载文件不存在'}});
    const path=join(contextStore.path(id,'runs',artifact.id),'result.docx');
    const file=await open(path,'r').catch(()=>null);
    if(!file)return reply.code(404).send({error:{message:'下载文件不存在'}});
    reply.header('Content-Disposition',"attachment; filename=ycore-result.docx; filename*=UTF-8''"+encodeURIComponent(artifact.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)));
    reply.header('Cache-Control','no-store');
    return reply.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(file.createReadStream());
  });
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
    schema:{body:{type:'object',required:['provider','model'],additionalProperties:false,properties:{provider:providerSchema,model:{type:'string',minLength:1,maxLength:200},apiKey:{type:'string',minLength:1,maxLength:8192},baseUrl:{type:'string',minLength:1,maxLength:2000},mode:{type:'string',enum:['catalog','custom']},api:{type:'string',enum:['openai-completions','openai-responses','anthropic-messages']},contextWindow:{type:'integer',minimum:1024,maximum:10000000},maxTokens:{type:'integer',minimum:1,maximum:1000000}}}},
  },async request=>{
    return updateModels(async()=>{
      const {apiKey,...settings}=request.body;
      delete settings.contextWindow;delete settings.maxTokens;
      if(settings.mode==='catalog'){delete settings.baseUrl;delete settings.api}
      await agent.configure(settings,apiKey);
      await store.write('settings.json',settings);return {ok:true};
    });
  });
  app.post<{Params:{id:string};Body:{text:string;editMode?:'review'|'direct';fullAccess?:boolean;formatRequested?:boolean}}>('/api/sessions/:id/messages',{
    schema:{body:{type:'object',required:['text'],additionalProperties:false,properties:{text:{type:'string',minLength:1,maxLength:100000},editMode:{type:'string',enum:['review','direct']},fullAccess:{type:'boolean'},formatRequested:{type:'boolean'}}}},
  },async request=>{
    if(configurationBusy())throw new Error('模型设置或登录正在进行，请稍后重试');
    const id=request.params.id;idle(id);editing.add(id);
    let s:SessionRecord;
    try{s=await store.get(id)}finally{editing.delete(id)}
    if(configurationBusy())throw new Error('模型设置或登录正在进行，请稍后重试');
    const text=request.body.text.trim();if(!text)throw new Error('请输入消息');
    if(request.body.formatRequested&&!s.requirements)throw new Error('请先上传排版要求文件');
    const run=new Run(id);
    run.formatRequested=request.body.formatRequested===true;
    runs.set(run.id,run);active.set(id,run.id);
    const started=performance.now();
    const finishRecord=(status:'completed'|'stopped'|'failed',error?:string)=>{
      const durationMs=Math.round(performance.now()-started);
      run.metrics.phases!.totalMs=durationMs;
      s.lastRun={id:run.id,status,startedAt:run.startedAt,durationMs,toolCalls:run.toolCalls,error};
    };
    const task=(async()=>{
      try{
        s.editMode=request.body.editMode??s.editMode??'review';
        s.fullAccess=request.body.fullAccess===true;
        s.messages.push({role:'user',content:text});
        s.lastRun={id:run.id,status:'running',startedAt:run.startedAt};
        if(s.messages.length===1)s.title=cleanSessionTitle(run.formatRequested?s.requirements?.name??text:text)||'新的文档会话';
        await store.save(s);run.emit('run.started',{startedAt:run.startedAt});
        await agent.execute(s,text,run);
        if(!run.controller.signal.aborted&&!run.formatRequested&&agent.summarizeTitle&&s.messages.filter(message=>message.role==='user').length===1){
          try{
            const title=await agent.summarizeTitle(s,run.controller.signal,run);
            if(title&&!run.controller.signal.aborted)s.title=cleanSessionTitle(title)||s.title;
          }catch{/* Title generation must never turn a successful document operation into a failure. */}
        }
        finishRecord(run.controller.signal.aborted?'stopped':'completed');
        await store.save(s);
        run.finish(run.controller.signal.aborted?'run.stopped':'run.completed');
      }catch(error){
        const message=error instanceof Error?error.message:'任务失败';
        finishRecord(run.controller.signal.aborted?'stopped':'failed',message);
        try{await store.save(s)}catch{/* Preserve the execution failure if storage also failed. */}
        run.finish(run.controller.signal.aborted?'run.stopped':'run.failed',message);
      }finally{await contextStore.write(id,run.id,'metrics',run.metrics).catch(()=>{});active.delete(id)}
    })();
    tasks.add(task);void task.finally(()=>tasks.delete(task));
    // Bound retained task histories; active tasks are never evicted.
    for(const [key,value] of runs){if(runs.size<=100)break;if(value.terminal)runs.delete(key)}
    return {runId:run.id,startedAt:run.startedAt};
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
