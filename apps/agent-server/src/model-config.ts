import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import type {AuthEvent,AuthPrompt,AuthType} from '@earendil-works/pi-ai';
import {Credentials} from './credentials.js';
import {fetchModels,initializeNetwork} from './network.js';
import {mistralProvider} from '@earendil-works/pi-ai/providers/mistral';
import {installModelCompatibility,MISTRAL_CHAT_COMPAT} from './model-compat.js';
import {getSupportedThinkingLevels,type ThinkingLevelMap} from '@earendil-works/pi-ai';
import {Store,type Settings} from './store.js';

export const CHATGPT_PROVIDER='openai-codex';

export type DiscoveredModel={id:string;name:string;contextWindow?:number;maxTokens?:number;input?:('text'|'image')[];reasoning?:boolean;thinkingLevelMap?:ThinkingLevelMap;defaultEffort?:string;compat?:{supportsStore:boolean;supportsReasoningEffort:boolean;maxTokensField:'max_tokens'}};
const effortNames=['minimal','low','medium','high','xhigh','max'] as const;
export function readEfforts(item:any,host:string,api:Settings['api']){
  const deepseek=host==='api.deepseek.com' && ['deepseek-flash','deepseek-v4-pro','deepseek-v4-flash'].includes(item.id);
  const raw=item.effort?.supported_levels??item.supported_reasoning_efforts??item.reasoning_efforts??item.capabilities?.reasoning_efforts??item.reasoning?.supported_levels;
  const enabled=item.capabilities?.reasoning??item.reasoning;
  if(enabled===false)return {reasoning:false};
  const values=Array.isArray(raw)?raw:deepseek?['low','high','max']:undefined;
  if(!values)return typeof enabled==='boolean'?{reasoning:enabled}:{};
  const levels=effortNames.filter(l=>values.includes(l));
  if(!levels.length)return {reasoning:false};
  const map:ThinkingLevelMap={off:deepseek&&api!=='openai-responses'?'off':values.includes('none')||deepseek?'none':values.includes('off')?'off':null};
  for(const l of effortNames)map[l]=levels.includes(l)?l:null;
  const preferred=item.effort?.default_level??item.default_reasoning_effort??item.reasoning?.default_level??(deepseek?'high':undefined);
  return {reasoning:true,thinkingLevelMap:map,...(levels.includes(preferred)?{defaultEffort:preferred as string}:{})};
}
type Discovery={models:DiscoveredModel[];expires:number};

type PublicPrompt={id:string;type:AuthPrompt['type'];message:string;placeholder?:string;options?:readonly {id:string;label:string;description?:string}[]};
export type LoginState={id:string;provider:string;status:'running'|'completed'|'failed'|'cancelled';events:AuthEvent[];prompt?:PublicPrompt;error?:string};
type Login={state:LoginState;controller:AbortController;answer?:(value:string)=>void;task?:Promise<void>};

/** pi owns provider discovery, login protocols, token refresh and model metadata. */
export class ModelConfiguration {
  private runtime?:Promise<ModelRuntime>;
  private credentials:Credentials;
  private login?:Login;
  private loginRunning=false;
  private discoveries=new Map<string,Discovery>();
  constructor(private store:Store){this.credentials=new Credentials(store)}
  get busy(){return this.loginRunning}
  async models(){
    await initializeNetwork();
    if(!this.runtime){
      this.runtime=ModelRuntime.create({credentials:this.credentials,modelsPath:join(this.store.root,'models.json'),modelsStorePath:join(this.store.root,'model-catalog.json')}).then(installModelCompatibility);
      void this.runtime.catch(()=>{this.runtime=undefined});
    }
    return this.runtime;
  }
  async catalog(){
    const runtime=await this.models();
    const available=new Set(runtime.getAvailableSnapshot().map(m=>`${m.provider}/${m.id}`));
    const modelView=(provider:string)=>runtime.getModels(provider).map(m=>({id:m.id,name:m.name,contextWindow:m.contextWindow,maxTokens:m.maxTokens,available:available.has(`${m.provider}/${m.id}`)}));
    const config=await this.store.read<{providers:Record<string,any>}>('models.json',{providers:{}});
    return {
      chatgpt:{id:CHATGPT_PROVIDER,name:'ChatGPT',configured:runtime.isUsingOAuth(CHATGPT_PROVIDER),models:modelView(CHATGPT_PROVIDER)},
      connections:Object.entries(config.providers).filter(([id,c])=>id!==CHATGPT_PROVIDER&&c.baseUrl).map(([id,c])=>({id,baseUrl:c.baseUrl,api:c.api??'openai-completions',configured:runtime.hasConfiguredAuth(id),models:modelView(id)})),
      error:runtime.getError(),
    };
  }
  async select(provider:string,model:string):Promise<Settings>{
    const runtime=await this.models();
    if(!runtime.getModels(provider).some(entry=>entry.id===model))throw new Error('请选择已保存配置中的模型');
    if(provider===CHATGPT_PROVIDER){
      if(!runtime.isUsingOAuth(provider))throw new Error('请先登录 ChatGPT');
      return {provider,model,mode:'catalog'};
    }
    const config=await this.store.read<{providers:Record<string,{baseUrl?:string;api?:Settings['api']}>}>('models.json',{providers:{}});
    const connection=Object.hasOwn(config.providers,provider)?config.providers[provider]:undefined;
    if(!connection?.baseUrl||!runtime.hasConfiguredAuth(provider))throw new Error('请先保存第三方配置和凭据');
    return {provider,model,mode:'custom',baseUrl:connection.baseUrl,api:connection.api??'openai-completions'};
  }
  async deleteConnection(provider:string){
    if(this.busy)throw new Error('请先完成或取消供应商登录');
    const current=await this.store.settings();
    if(provider===CHATGPT_PROVIDER){
      await this.logout(provider);
    }else{
      const config=await this.store.read<{providers:Record<string,unknown>}>('models.json',{providers:{}});
      if(!Object.hasOwn(config.providers,provider))throw new Error('连接不存在');
      const next=structuredClone(config);
      delete next.providers[provider];
      await this.store.write('models.json',next);
      try{
        await this.credentials.delete(provider);
      }catch(error){
        await this.store.write('models.json',config);
        throw error;
      }
      this.runtime=undefined;
      this.discoveries.clear();
    }
    if(current.provider===provider)await this.store.write('settings.json',{provider:'',model:''});
  }
  async refresh(provider:string){
    if(provider!==CHATGPT_PROVIDER)throw new Error('第三方接口请使用获取模型列表');
    const runtime=await this.models();
    const result=await runtime.refresh({providers:[provider],allowNetwork:true,force:true,signal:AbortSignal.timeout(30000)});
    if(result.errors.size||result.aborted)throw new Error('刷新模型目录失败，请检查连接和认证后重试；原目录已保留');
    return this.catalog();
  }
  private validateCustom(settings:Settings){
    if(!settings.provider.trim())throw new Error('请填写连接名称');
    if(settings.provider===CHATGPT_PROVIDER||['__proto__','constructor','prototype'].includes(settings.provider))throw new Error('请为第三方连接使用独立名称');
    if(!settings.baseUrl)throw new Error('自定义供应商需要接口地址');
    const url=new URL(settings.baseUrl);
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('模型地址必须为不含凭据、查询参数或片段的 HTTP(S) 地址');
    return url;
  }
  private async customKey(provider:string,key?:string){
    if(key)return key;
    const credential=await this.credentials.read(provider);
    return credential?.type==='api_key'?credential.key:undefined;
  }
  private async discoveryKey(settings:Settings,apiKey?:string){
    return createHash('sha256').update(JSON.stringify([settings.provider,settings.baseUrl?.replace(/\/+$/,''),settings.api??'openai-completions',await this.customKey(settings.provider,apiKey)??''])).digest('hex');
  }
  private remember(key:string,models:DiscoveredModel[]){
    for(const [id,item] of this.discoveries)if(item.expires<Date.now())this.discoveries.delete(id);
    if(this.discoveries.size>=20)this.discoveries.delete(this.discoveries.keys().next().value!);
    this.discoveries.set(key,{models,expires:Date.now()+30*60*1000});
  }
  async discover(settings:Settings,apiKey?:string){
    const base=this.validateCustom(settings);
    const key=await this.customKey(settings.provider,apiKey);
    const mistral=base.hostname==='api.mistral.ai'?mistralProvider():undefined;
    // A models endpoint is separate from pi's static catalog. Drafts never change saved settings.
    const url=new URL(base.href.replace(/\/+$/,'')+'/models');
    const headers:Record<string,string>={Accept:'application/json'};
    if(settings.api==='anthropic-messages'){
      headers['anthropic-version']='2023-06-01';if(key)headers['x-api-key']=key;
    }else if(key)headers.Authorization=`Bearer ${key}`;
    const models=new Map<string,DiscoveredModel>();
    const signal=AbortSignal.timeout(30000);
    try{
      for(let page=0;page<20;page++){
        const response=await fetchModels(url,headers,signal);
        if(!response.ok)throw new Error(`模型列表请求失败（HTTP ${response.status}）`);
        if(!response.body)throw new Error('接口未返回模型列表');
        const reader=response.body.getReader();const chunks:Uint8Array[]=[];let size=0;
        try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2*1024*1024)throw new Error('模型列表响应过大');chunks.push(value)}}finally{await reader.cancel()}
        const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(!Array.isArray(data.data))throw new Error('接口未返回标准 data 模型列表；请确认该接口支持模型目录');
        const positive=(...values:unknown[])=>values.find((v):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=10000000);
        for(const item of data.data){
          if(typeof item?.id!=='string'||!item.id||item.id.length>200)continue;
          // Only explicitly excluded capabilities are filtered; generic OpenAI lists omit capabilities.
          if(item.capabilities?.completion_chat===false||item.capabilities?.function_calling===false)continue;
          const known=mistral?.getModels().find(m=>m.id===item.id);
          const contextWindow=positive(item.max_context_length,item.context_length,item.context_window,item.contextWindow,known?.contextWindow);
          const maxTokens=positive(item.max_output_tokens,item.max_completion_tokens,item.top_provider?.max_completion_tokens,item.maxTokens,known?.maxTokens);
          models.set(item.id,{id:item.id,name:typeof item.display_name==='string'?item.display_name:typeof item.name==='string'?item.name:item.id,
            ...(contextWindow?{contextWindow}:{}),...(maxTokens?{maxTokens:contextWindow?Math.min(contextWindow,maxTokens):maxTokens}:{}),
            ...(typeof item.capabilities?.vision==='boolean'?{input:item.capabilities.vision?['text','image']:['text']}:{}),
            ...readEfforts(item,base.hostname,settings.api),
            ...(mistral&&(settings.api??'openai-completions')==='openai-completions'?{compat:MISTRAL_CHAT_COMPAT}:{}),
          });
        }
        if(!data.has_more){
          const list=[...models.values()].sort((a,b)=>a.id.localeCompare(b.id));
          this.remember(await this.discoveryKey(settings,apiKey),list);
          return {models:list};
        }
        if(typeof data.last_id!=='string'||!data.last_id)throw new Error('模型列表分页信息不完整');
        url.searchParams.set('after_id',data.last_id);
      }
      throw new Error('模型列表分页过多，请联系供应商检查目录接口');
    }catch(error){
      if(error instanceof Error&&/^(模型列表|接口未返回)/.test(error.message))throw error;
      throw new Error('无法获取模型列表，请检查接口地址、密钥和网络；地址应包含服务商要求的版本路径，例如 /v1');
    }
  }
  async wordModel(settings:Settings,refresh=false){
    const active=(await this.models()).getModel(settings.provider,settings.model);
    if(!active)return {model:undefined,levels:[]};
    let model=active,defaultLevel:string|undefined;
    if(settings.mode!=='catalog'&&settings.baseUrl){
      const key=await this.discoveryKey(settings);
      let cache=this.discoveries.get(key);
      if(refresh&&(!cache||cache.expires<Date.now())){
        await this.discover(settings);
        cache=this.discoveries.get(key);
      }
      const stored=await this.store.read<{providers:Record<string,{models:DiscoveredModel[]}>}>('models.json',{providers:{}});
      const meta=(cache?.models??stored.providers[settings.provider]?.models)?.find(m=>m.id===settings.model);
      const fallback=readEfforts({id:settings.model},new URL(settings.baseUrl).hostname,settings.api);
      const resolved:Partial<DiscoveredModel>=meta?.reasoning!==undefined?meta:fallback;
      if(resolved.reasoning!==undefined){
        model={...active,reasoning:resolved.reasoning,thinkingLevelMap:resolved.thinkingLevelMap};
        defaultLevel=resolved.defaultEffort;
      }
    }
    const levels=getSupportedThinkingLevels(model);
    return {model,levels,defaultLevel:levels.find(l=>l===defaultLevel)??(levels.includes('medium')?'medium':levels[0])};
  }
  async testConnection(settings:Settings,apiKey?:string){
    const start=Date.now();
    if(settings.mode!=='catalog'){
      const result=await this.discover(settings,apiKey);
      return {ok:true,latencyMs:Date.now()-start,modelCount:result.models.length,message:'接口连接与模型目录认证成功'};
    }
    return this.probeModel(settings,apiKey);
  }
  async probeModel(settings:Settings,apiKey?:string){
    const start=Date.now();let runtime:ModelRuntime;
    if(settings.mode==='catalog'){
      if(settings.provider!==CHATGPT_PROVIDER)throw new Error('仅开放 ChatGPT 账号连接');
      runtime=await this.models();
      if(!runtime.isUsingOAuth(CHATGPT_PROVIDER))throw new Error('请先登录 ChatGPT');
    }else{
      this.validateCustom(settings);const key=await this.customKey(settings.provider,apiKey);
      if(!key)throw new Error('请填写 API Key；无需认证的本地接口可填写任意占位值');
      await initializeNetwork();
      const cached=this.discoveries.get(await this.discoveryKey(settings,apiKey));
      const metadata=(cached&&cached.expires>Date.now()?cached.models:(await this.discover(settings,apiKey)).models).find(m=>m.id===settings.model);
      if(!metadata)throw new Error('所选模型不在供应商目录中');
      runtime=installModelCompatibility(await ModelRuntime.create({modelsPath:null,refreshOnCreate:false,credentials:{read:async()=>undefined,list:async()=>[],modify:async()=>undefined,delete:async()=>{}}}));
      runtime.registerProvider(settings.provider,{baseUrl:settings.baseUrl,api:settings.api??'openai-completions',models:[{
        input:['text'],reasoning:false,
        cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:metadata.contextWindow??128000,maxTokens:metadata.maxTokens??16384,...metadata,
      }]});
      await runtime.setRuntimeApiKey(settings.provider,key);
    }
    const model=runtime.getModel(settings.provider,settings.model);
    if(!model)throw new Error('请选择有效模型');
    let httpStatus:number|undefined;
    try{
      const result=await runtime.completeSimple(model,{messages:[{role:'user',content:'Reply with OK only.',timestamp:Date.now()}]},
        {maxTokens:32,transport:'sse',maxRetries:0,signal:AbortSignal.timeout(30000),onResponse:response=>{httpStatus=response.status}});
      if(result.stopReason==='error'||result.stopReason==='aborted')throw new Error('调用未成功');
      if(!result.content.some(c=>c.type==='text'&&c.text.trim()))throw new Error('模型未返回文字');
      return {ok:true,latencyMs:Date.now()-start,model:settings.model,message:'模型已成功返回文本响应'};
    }catch{throw new Error(`模型调用失败${httpStatus?`（HTTP ${httpStatus}）`:''}，请检查密钥、接口协议、模型权限和额度；获取模型列表成功不代表模型可调用`)}
  }
  async configure(settings:Settings,apiKey?:string){
    if(this.busy)throw new Error('请先完成或取消供应商登录');
    const custom=settings.mode==='custom'||(!settings.mode&&!!settings.baseUrl);
    if(!custom&&settings.provider!==CHATGPT_PROVIDER)throw new Error('请选择 ChatGPT 或自定义第三方接口');
    if(!custom&&apiKey)throw new Error('ChatGPT 连接仅支持 OAuth 登录');
    if(custom){
      this.validateCustom(settings);
      // Trust only metadata fetched by this backend for this exact endpoint and credential.
      const discovery=this.discoveries.get(await this.discoveryKey(settings,apiKey));
      const list=discovery&&discovery.expires>Date.now()?discovery.models:(await this.discover(settings,apiKey)).models;
      const selected=list.find(m=>m.id===settings.model);
      if(!selected)throw new Error('所选模型不在供应商目录中，请重新获取目录并选择');
      const previous=await this.store.read<{providers:Record<string,any>}>('models.json',{providers:{}});
      const config=structuredClone(previous);
      const registered=list.map(m=>({...m,...(m.contextWindow&&!m.maxTokens?{maxTokens:Math.min(m.contextWindow,16384)}:{})}));
      config.providers[settings.provider]={baseUrl:settings.baseUrl,api:settings.api??'openai-completions',models:registered};
      await this.store.write('models.json',config);
      try{
        await (await this.models()).refresh({allowNetwork:false});
        const runtime=await this.models();
        if(runtime.getError()||!runtime.getModel(settings.provider,settings.model))throw new Error('自定义模型配置无效');
      }catch(error){await this.store.write('models.json',previous);await (await this.models()).refresh({allowNetwork:false});throw error}
    }
    const runtime=await this.models();
    if(!runtime.getModel(settings.provider,settings.model))throw new Error('模型不存在，请刷新目录或添加自定义供应商');
    if(apiKey){
      await this.credentials.set(settings.provider,apiKey);
      await runtime.refresh({providers:[settings.provider],allowNetwork:false});
    }
  }
  async startLogin(provider:string,type:AuthType){
    if(provider!==CHATGPT_PROVIDER||type!=='oauth')throw new Error('仅开放 ChatGPT OAuth 登录');
    if(this.busy)throw new Error('已有登录正在进行');
    // Claim before awaiting initialization so concurrent HTTP requests cannot start two flows.
    this.loginRunning=true;
    try{
      const runtime=await this.models();const p=runtime.getProvider(provider);
      if(!p||(type==='oauth'?!p.auth.oauth:!p.auth.apiKey?.login))throw new Error('供应商不支持此认证方式');
      const device=await this.store.read<{id:string}>('device.json',{id:randomUUID()});
      await this.store.write('device.json',device);
      const login:Login={state:{id:randomUUID(),provider,status:'running',events:[]},controller:new AbortController()};
      this.login=login;
      const timeout=setTimeout(()=>login.controller.abort(),10*60*1000);timeout.unref();
      login.task=(async()=>{
        try{
          await runtime.login(provider,type,{
            signal:login.controller.signal,
            notify:event=>{if(login.state.status==='running'){login.state.events.push(event);if(login.state.events.length>30)login.state.events.shift()}},
            prompt:prompt=>this.prompt(login,prompt),
          },{getDeviceId:()=>device.id,agentName:'YCore'});
          login.state.status='completed';
        }catch{
          login.state.status=login.controller.signal.aborted?'cancelled':'failed';
          // Provider errors may contain tokens or returned authorization codes.
          if(login.state.status==='failed')login.state.error='认证未完成，请检查账号、网络与授权信息后重试';
        }finally{
          clearTimeout(timeout);delete login.state.prompt;delete login.answer;
          login.state.events=[];this.loginRunning=false;
        }
      })();
      return this.loginState(login.state.id);
    }catch(error){this.loginRunning=false;throw error}
  }
  private prompt(login:Login,prompt:AuthPrompt):Promise<string>{
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      const signals=[login.controller.signal,...(prompt.signal?[prompt.signal]:[])];
      const cleanup=()=>{for(const signal of signals)signal.removeEventListener('abort',abort);if(login.state.prompt?.id===id){delete login.state.prompt;delete login.answer}};
      const abort=()=>{cleanup();reject(new Error('Login cancelled'))};
      if(signals.some(signal=>signal.aborted)){abort();return}
      login.state.prompt={id,type:prompt.type,message:prompt.message,...('placeholder' in prompt?{placeholder:prompt.placeholder}:{}),...('options' in prompt?{options:prompt.options}:{})};
      login.answer=value=>{cleanup();resolve(value)};
      for(const signal of signals)signal.addEventListener('abort',abort,{once:true});
    });
  }
  loginState(id?:string){
    if(!id)return this.login?structuredClone(this.login.state):null;
    if(this.login?.state.id!==id)throw new Error('登录请求已失效');
    return structuredClone(this.login.state);
  }
  answerLogin(id:string,promptId:string,value:string){
    this.loginState(id);const login=this.login!;
    if(!login.answer||login.state.prompt?.id!==promptId||login.state.status!=='running')throw new Error('此认证步骤已结束，请刷新');
    if(login.state.prompt.type==='select'&&!login.state.prompt.options?.some(option=>option.id===value))throw new Error('请选择有效选项');
    login.answer(value);return {ok:true};
  }
  cancelLogin(id:string){this.loginState(id);if(this.login!.state.status==='running')this.login!.controller.abort();return {ok:true}}
  async logout(provider:string){
    if(this.busy)throw new Error('请先完成或取消供应商登录');
    await (await this.models()).logout(provider);
  }
  async close(){
    this.login?.controller.abort();await this.login?.task;
    if(this.runtime)await (await this.runtime).settleCredentialWrites();
  }
}
