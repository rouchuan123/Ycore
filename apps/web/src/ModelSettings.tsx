import React,{useEffect,useState} from 'react';
import {X} from 'lucide-react';

type Settings={provider:string;model:string;baseUrl?:string;mode?:'catalog'|'custom';api?:string;contextWindow?:number;maxTokens?:number};
type Model={id:string;name:string;contextWindow:number;maxTokens:number;available:boolean};
type Connection={id:string;baseUrl:string;api:string;configured:boolean;models:Model[]};
type Catalog={chatgpt:{id:string;configured:boolean;models:Model[]};connections:Connection[];error?:string};
const CHATGPT='openai-codex';
type AuthEvent={type:string;url?:string;instructions?:string;userCode?:string;verificationUri?:string;message?:string;links?:{url:string;label?:string}[]};
type Login={id:string;provider:string;status:string;error?:string;events:AuthEvent[];prompt?:{id:string;type:string;message:string;placeholder?:string;options?:{id:string;label:string;description?:string}[]}};
async function request(path:string,body?:unknown){
  const response=await fetch('/api'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw new Error(data.error?.message??'请求失败');return data;
}
function AuthLink({url,label}:{url?:string;label:string}){
  try{const parsed=new URL(url??'');if(!['https:','http:'].includes(parsed.protocol)||parsed.username||parsed.password)return null;
    return <a href={parsed.href} target="_blank" rel="noopener noreferrer">{label}</a>;
  }catch{return null}
}

export function ModelSettings({current,onClose,onSaved}:{current:Settings;onClose:()=>void;onSaved:()=>void}){
  const [catalog,setCatalog]=useState<Catalog|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [mode,setMode]=useState<'catalog'|'custom'>(current.provider&&current.provider!==CHATGPT?'custom':'catalog');
  const [provider,setProvider]=useState(current.provider===CHATGPT?'':current.provider??''),[model,setModel]=useState(current.model??'');
  const [baseUrl,setBaseUrl]=useState(current.baseUrl??''),[api,setApi]=useState(current.api??'openai-completions');
  const [key,setKey]=useState(''),[connected,setConnected]=useState(false);
  const [login,setLogin]=useState<Login|null>(null),[answer,setAnswer]=useState('');
  const [discovered,setDiscovered]=useState<{id:string;name:string;contextWindow?:number;maxTokens?:number}[]>([]),[notice,setNotice]=useState('');
  const loggingIn=login?.status==='running';
  const disabled=busy||loading||loggingIn;
  const savedConnection=catalog?.connections.find(connection=>connection.id===provider);
  const usingSaved=!!savedConnection?.configured&&savedConnection.baseUrl===baseUrl&&savedConnection.api===api&&!key;
  const selectedModel=mode==='catalog'?catalog?.chatgpt.models.find(m=>m.id===model):undefined;
  const report=(e:unknown)=>setError(e instanceof Error?e.message:'请求失败');
  async function reload(){const data=await request('/models');setCatalog(data);if(data.error)setError('部分模型配置未加载，请检查本地 models.json');}
  useEffect(()=>{
    let cancelled=false;
    void Promise.all([request('/models'),request('/auth/login')]).then(([data,pending])=>{
      if(cancelled)return;setCatalog(data);
      if(data.error)setError('部分模型配置未加载，请检查本地 models.json');
      const existing=data.connections.find((c:Connection)=>c.id===current.provider);
      if(existing){setBaseUrl(current.baseUrl??existing.baseUrl);setApi(current.api??existing.api)}
      if(pending?.status==='running'){setLogin(pending);setMode('catalog')}
    }).catch(e=>{if(!cancelled)report(e)}).finally(()=>{if(!cancelled)setLoading(false)});
    return()=>{cancelled=true};
  },[]);
  useEffect(()=>{
    if(!login||login.status!=='running')return;
    let cancelled=false;let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{
      try{
        const next=await request('/auth/login/'+login.id);if(cancelled)return;setLogin(next);
        if(next.status==='running')timer=setTimeout(poll,750);
        else{setAnswer('');await reload()}
      }catch(e){if(!cancelled){report(e);timer=setTimeout(poll,2000)}}
    };
    timer=setTimeout(poll,250);return()=>{cancelled=true;clearTimeout(timer)};
  },[login?.id,login?.status]);
  useEffect(()=>{setAnswer('')},[login?.prompt?.id]);
  useEffect(()=>{setNotice('');setDiscovered([]);setConnected(false);if(mode==='custom')setModel(current.provider===provider&&current.baseUrl===baseUrl&&current.api===api&&!key?current.model:'')},[mode,provider,baseUrl,api,key]);
  useEffect(()=>{setNotice('')},[model]);
  function draft(){return mode==='custom'?{provider:provider.trim(),model:model.trim(),mode,baseUrl:baseUrl.trim(),api,apiKey:key||undefined}:{provider:CHATGPT,model,mode}}
  function chooseConnection(id:string){
    const c=catalog?.connections.find(c=>c.id===id);setProvider(c?.id??'');setBaseUrl(c?.baseUrl??'');setApi(c?.api??'openai-completions');setKey('');
    setModel('');setConnected(false);setDiscovered([]);
  }
  async function act(operation:()=>Promise<void>){setBusy(true);setError('');try{await operation()}catch(e){report(e)}finally{setBusy(false)}}
  async function save(){await act(async()=>{
    const settings=draft();
    if(mode==='catalog'||(usingSaved&&savedConnection?.models.some(entry=>entry.id===model))){
      await request('/models/select',{provider:settings.provider,model:settings.model});
    }else{
      const response=await fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error?.message??'保存失败');
    }
    setKey('');onSaved();onClose();
  })}
  async function removeConnection(id:string){
    if(!window.confirm(id===CHATGPT?'删除本机 ChatGPT 配置并退出登录？':'删除连接“'+id+'”及其本机凭据？'))return;
    await act(async()=>{
      const response=await fetch('/api/models/connections/'+encodeURIComponent(id),{method:'DELETE'});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error?.message??'删除失败');
      if(id===CHATGPT){setLogin(null);setModel('')}else chooseConnection('');
      await reload();onSaved();
    });
  }
  async function dismiss(){await act(async()=>{if(loggingIn)await request('/auth/login/'+login!.id+'/cancel',{});onClose()})}
  return <div className="modal-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="settings-title" className="modal model-settings">
    <button className="icon close" aria-label="关闭设置" disabled={busy} onClick={()=>void dismiss()}><X/></button>
    <h2 id="settings-title">模型与连接</h2><p>使用 ChatGPT 账号或第三方兼容接口。凭据加密保存在本机。</p>
    {error&&<div className="settings-error" role="alert">{error}</div>}
    <div className="settings-tabs"><button disabled={disabled} aria-pressed={mode==='catalog'} onClick={()=>{setMode('catalog');setModel(current.provider===CHATGPT?current.model:'');setError('')}}>ChatGPT 订阅</button><button disabled={disabled} aria-pressed={mode==='custom'} onClick={()=>{setMode('custom');setModel('');setLogin(null);setError('')}}>第三方兼容接口</button></div>
    {mode==='catalog'?<>
      <div className="provider-auth">
        <p>{catalog?.chatgpt.configured?'ChatGPT 账号已连接':'尚未登录 ChatGPT'} · 可用模型与额度由账号决定</p>
        <div className="settings-actions"><button disabled={disabled} onClick={()=>void act(async()=>{setLogin(await request('/auth/login',{provider:CHATGPT,type:'oauth'}))})}>{catalog?.chatgpt.configured?'重新登录 ChatGPT':'登录 ChatGPT'}</button>
        {catalog?.chatgpt.configured&&<button disabled={disabled} onClick={()=>void removeConnection(CHATGPT)}>删除 ChatGPT 配置</button>}</div>
      </div>
      {login&&<div className="login-panel" role="status">
        <strong>{login.status==='running'?'正在连接账号':login.status==='completed'?'账号已连接':login.status==='cancelled'?'登录已取消':'登录未完成'}</strong>
        {login.error&&<p>{login.error}</p>}
        {login.events.map((event,i)=><div key={i}>{event.type==='auth_url'?<><AuthLink url={event.url} label="打开授权页面"/>{event.instructions&&<p>{event.instructions}</p>}</>:event.type==='device_code'?<><p>设备授权码：<code className="device-code">{event.userCode}</code></p><AuthLink url={event.verificationUri} label="打开设备授权页面"/></>:<><p>{event.message}</p>{event.links?.map(link=><AuthLink key={link.url} url={link.url} label={link.label??'查看说明'}/>)}</>}</div>)}
        {loggingIn&&login.prompt&&<form onSubmit={e=>{e.preventDefault();void act(async()=>{await request('/auth/login/'+login.id+'/answer',{promptId:login.prompt!.id,value:answer});setAnswer('');setLogin(await request('/auth/login/'+login.id))})}}>
          <label>{login.prompt.message}{login.prompt.type==='select'?<select aria-label="认证选项" value={answer} onChange={e=>setAnswer(e.target.value)}><option value="">请选择</option>{login.prompt.options?.map(option=><option key={option.id} value={option.id}>{option.label}{option.description?' · '+option.description:''}</option>)}</select>:<input aria-label="认证信息" type={login.prompt.type==='secret'||login.prompt.type==='manual_code'?'password':'text'} autoComplete="off" placeholder={login.prompt.placeholder} value={answer} onChange={e=>setAnswer(e.target.value)}/>}</label>
          <button className="primary" disabled={busy||!answer.trim()} type="submit">继续认证</button>
        </form>}
        {loggingIn&&<button className="cancel-login" disabled={busy} onClick={()=>void act(async()=>{await request('/auth/login/'+login.id+'/cancel',{})})}>取消登录</button>}
        {login.status==='completed'&&<p>可刷新模型列表获取此账号可用的模型。</p>}
      </div>}
      <label>模型<select aria-label="ChatGPT 模型" disabled={disabled} value={model} onChange={e=>setModel(e.target.value)}><option value="">请选择模型</option>{catalog?.chatgpt.models.map(m=><option key={m.id} value={m.id}>{m.name||m.id}{m.name!==m.id?' · '+m.id:''}</option>)}</select></label>
      {selectedModel&&<p>上下文 {selectedModel.contextWindow.toLocaleString()} tokens · 最大输出 {selectedModel.maxTokens.toLocaleString()} tokens</p>}
      <button className="refresh-models" disabled={disabled} onClick={()=>void act(async()=>{setCatalog(await request('/models/refresh',{provider:CHATGPT}));setNotice('ChatGPT 模型目录已更新')})}>获取模型目录</button>
    </>:<>
      <p>填写地址和密钥，先测试连通，再获取模型目录并选择模型。模型参数自动采用供应商返回的配置。</p>
      {!!catalog?.connections.length&&<label>已保存的连接<select aria-label="已保存的连接" disabled={disabled} value={catalog.connections.some(c=>c.id===provider)?provider:''} onChange={e=>chooseConnection(e.target.value)}><option value="">新建连接</option>{catalog.connections.map(c=><option key={c.id} value={c.id}>{c.id}</option>)}</select></label>}
      {savedConnection&&<button disabled={disabled} onClick={()=>void removeConnection(savedConnection.id)}>删除此连接</button>}
      <fieldset disabled={disabled} className="connection-fields">
      <label>连接名称<input value={provider} onChange={e=>setProvider(e.target.value)} placeholder="例如 my-provider"/></label>
      <label>接口地址<input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="https://example.com/v1"/></label><p>填写 API 基础地址，保留服务商要求的 /v1 等路径；不要包含 /chat/completions 或 /models。</p>
      <label>接口协议<select value={api} onChange={e=>setApi(e.target.value)}><option value="openai-completions">OpenAI Chat Completions</option><option value="openai-responses">OpenAI Responses</option><option value="anthropic-messages">Anthropic Messages</option></select></label>
      <label>API Key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)} placeholder="留空使用此连接已保存的密钥"/></label>
      </fieldset>
      <div className="settings-actions connection-steps">
      <button disabled={disabled||!provider.trim()||!baseUrl.trim()} onClick={()=>void act(async()=>{setConnected(false);setDiscovered([]);setModel('');setNotice('');const result=await request('/models/test',draft());setConnected(true);setNotice(`连接成功 · ${result.latencyMs} ms，可以获取模型目录`)})}>1. 测试连通</button>
      <button disabled={disabled||!connected} onClick={()=>void act(async()=>{setDiscovered([]);setModel('');const data=await request('/models/discover',draft());setDiscovered(data.models);setNotice(data.models.length?`已获取 ${data.models.length} 个模型，请选择模型`:'供应商未返回可用于文档助手的聊天模型')})}>2. 获取模型目录</button>
      </div>
      {(usingSaved||discovered.length>0)&&<label>选择模型<select aria-label="接口返回的模型" disabled={disabled} value={model} onChange={e=>setModel(e.target.value)}><option value="">请选择模型</option>{(discovered.length?discovered:savedConnection?.models??[]).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
      {discovered.find(m=>m.id===model)&&<p className="model-metadata">{(()=>{const m=discovered.find(m=>m.id===model)!;return [m.contextWindow?`上下文 ${m.contextWindow.toLocaleString()} tokens`:'',m.maxTokens?`最大输出 ${m.maxTokens.toLocaleString()} tokens`:''].filter(Boolean).join(' · ')||'使用接口默认模型配置'})()}。供应商未提供的参数由 pi 自动采用默认配置。</p>}
      <p>测试连通检查接口认证和模型目录访问，不发送生成请求，也不读取 Word 文档。</p>
    </>}
    {notice&&<p className="connection-notice" role="status">{notice}</p>}
    {mode==='catalog'&&<><p>测试 ChatGPT 会发送一条简短请求，可能消耗少量额度；不会读取文档。</p>
    <button className="refresh-models" disabled={disabled||!model||!catalog?.chatgpt.configured} onClick={()=>void act(async()=>{setNotice('');const result=await request('/models/test',draft());setNotice(`连接成功 · ${result.model} · ${result.latencyMs} ms`)})}>测试连通</button></>}
    <button className="primary" disabled={disabled||!model||(mode==='catalog'?!selectedModel||!catalog?.chatgpt.configured:!(usingSaved&&savedConnection?.models.some(m=>m.id===model))&&(!connected||!discovered.some(m=>m.id===model)))} onClick={()=>void save()}>{busy?'正在处理…':'保存模型选择'}</button>
  </section></div>;
}
