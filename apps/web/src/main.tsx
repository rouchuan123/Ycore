import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {FileText, Plus, Settings, RefreshCw, Send, Square, PanelLeftClose, Check, AlertCircle, MessageSquare, X, FileSearch} from 'lucide-react';
import './style.css';
import {Markdown} from './Markdown';

type Session = {id:string; title:string; documentId?:string; documentName?:string; lastRun?:{status:string;error?:string}; messages:Message[]};
type Message = {role:string; content:string};
type Document = {document_id:string; name:string; path:string|null; saved:boolean; read_only:boolean};
type RunEvent = {id:number; type:string; data:any};
async function api(path:string, method='GET', body?:unknown) {
  const response=await fetch('/api'+path,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json(); if(!response.ok) throw new Error(data.error?.message||data.message||'请求失败'); return data;
}

function toolLabel(name:string){return ({word_replace_text:'替换文字',word_insert_text:'插入文字',word_delete_range:'删除文字',word_find_text:'定位原文',word_read_content:'读取正文',word_get_document_info:'读取文档状态',word_get_selection:'读取当前选区',word_apply_style:'应用样式',word_set_format:'设置格式',word_add_comment:'添加批注',word_insert_table:'插入表格',word_save_document:'保存文档',word_export_pdf:'导出 PDF',word_review_revisions:'处理修订'} as Record<string,string>)[name]||name}

function App(){
  const [sessions,setSessions]=useState<Session[]>([]),[active,setActive]=useState<Session|null>(null);
  const [documents,setDocuments]=useState<Document[]>([]),[draft,setDraft]=useState('');
  const [error,setError]=useState(''),[status,setStatus]=useState<any>({}),[running,setRunning]=useState(false);
  const [events,setEvents]=useState<RunEvent[]>([]),[answer,setAnswer]=useState('');
  const [context,setContext]=useState<any>(null),[contextBusy,setContextBusy]=useState(false);
  const [settings,setSettings]=useState(false),[sidebar,setSidebar]=useState(()=>window.innerWidth>600);
  const [model,setModel]=useState(''),[provider,setProvider]=useState(''),[key,setKey]=useState(''),[baseUrl,setBaseUrl]=useState('');
  const [approval,setApproval]=useState<any>(null),[runId,setRunId]=useState('');
  const stream=useRef<EventSource|null>(null),bottom=useRef<HTMLDivElement>(null);
  const lastEvent=useRef(0);
  const recoveryTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const sending=useRef(false);
  const [stopping,setStopping]=useState(false);
  const report=(e:unknown)=>setError(e instanceof Error?e.message:String(e));
  async function refresh(){try{const [s,t]=await Promise.all([api('/sessions'),api('/status')]);setSessions(s.sessions);setStatus(t);if(!active&&s.sessions.length)await select(s.sessions[0].id);}catch(e){report(e)}}
  async function refreshDocs(){try{const d=await api('/documents');setDocuments(d.documents||[])}catch(e){report(e)}}
  async function select(id:string){if(running)return;try{const s=await api('/sessions/'+id);setActive(s);setContext(null);setEvents([]);setAnswer('');setApproval(null);setError(s.lastRun?.status==='interrupted'?s.lastRun.error||'上次任务中断，请检查 Word':'' );if(s.activeRun)connect(s.activeRun,s.id);}catch(e){report(e)}}
  async function create(){if(running)return;try{const s=await api('/sessions','POST',{});setSessions(v=>[s,...v]);setActive(s);setEvents([]);setAnswer('')}catch(e){report(e)}}
  useEffect(()=>{void refresh();void refreshDocs();return()=>{stream.current?.close();if(recoveryTimer.current)clearTimeout(recoveryTimer.current)}},[]);
  useEffect(()=>{bottom.current?.scrollIntoView({behavior:'smooth'})},[answer,events.length,active?.messages.length]);
  function connect(id:string,sessionId:string){stream.current?.close();if(recoveryTimer.current)clearTimeout(recoveryTimer.current);setStopping(false);lastEvent.current=0;setRunId(id);setRunning(true);const source=new EventSource('/api/runs/'+id+'/events');stream.current=source;
    source.onmessage=async event=>{if(stream.current!==source)return;const entry:RunEvent=JSON.parse(event.data);if(entry.id<=lastEvent.current)return;lastEvent.current=entry.id;setEvents(v=>[...v,entry]);
      if(entry.type==='run.stopping')setStopping(true);
      if(entry.type==='assistant.delta')setAnswer(v=>v+entry.data.text);
      if(entry.type==='approval.requested')setApproval(entry.data);
      if(entry.type==='approval.resolved')setApproval((current:any)=>current?.id===entry.data.id?null:current);
      if(['run.completed','run.failed','run.stopped'].includes(entry.type)){source.close();setRunning(false);setStopping(false);setApproval(null);if(recoveryTimer.current)clearTimeout(recoveryTimer.current);if(entry.data.error)setError(entry.data.error);try{const s=await api('/sessions/'+entry.data.sessionId);setActive(s);setAnswer('');setSessions(v=>v.map(x=>x.id===s.id?s:x));}catch(e){report(e)}}};
    const recover=async()=>{
      if(stream.current!==source)return;
      try{
        const recovered=await api('/sessions/'+sessionId);
        if(stream.current!==source)return;
        if(recovered.activeRun===id){recoveryTimer.current=setTimeout(recover,2000);return}
        source.close();setRunning(false);setStopping(false);setApproval(null);setAnswer('');setActive(recovered);
        setSessions(v=>v.map(s=>s.id===sessionId?recovered:s));
        setError(recovered.lastRun?.error||'任务连接已恢复，请检查最后结果。');
        void refreshDocs();
      }catch{if(stream.current===source)recoveryTimer.current=setTimeout(recover,2000)}
    };
    source.onopen=()=>{if(recoveryTimer.current)clearTimeout(recoveryTimer.current)};
    source.onerror=()=>{if(stream.current!==source)return;setError('进度连接中断，正在检查后台任务状态。');if(recoveryTimer.current)clearTimeout(recoveryTimer.current);recoveryTimer.current=setTimeout(recover,1000)};
  }
  async function send(){if(!draft.trim()||running||sending.current)return;sending.current=true;try{setError('');let s=active;if(!s){s=await api('/sessions','POST',{});setSessions(v=>[s!,...v])}const text=draft;const result=await api('/sessions/'+s!.id+'/messages','POST',{text});setActive({...s!,messages:[...s!.messages,{role:'user',content:text}]});setDraft('');setEvents([]);setAnswer('');connect(result.runId,s!.id)}catch(e){report(e)}finally{sending.current=false}}
  async function inspect(view:'selection'|'body'|'checks'){if(!active)return;setContextBusy(true);try{const result=await api('/sessions/'+active.id+'/document-context?view='+view);setContext({...result,view});setError('')}catch(e){report(e)}finally{setContextBusy(false)}}
  async function bind(documentId:string){if(!active)return;try{setActive(await api('/sessions/'+active.id+'/document','PUT',{documentId:documentId||null}));setContext(null)}catch(e){report(e)}}
  async function saveSettings(){try{await api('/settings','PUT',{provider,model,baseUrl:baseUrl.trim()||undefined,apiKey:key||undefined});setKey('');setSettings(false);await refresh()}catch(e){report(e)}}
  async function decide(approved:boolean){try{await api('/approvals/'+approval.id,'POST',{approved});setApproval(null)}catch(e){report(e)}}
  const doc=documents.find(d=>d.document_id===active?.documentId);
  const activity=events.filter(e=>e.type.startsWith('tool.')||e.type==='run.started');
  return <div className={'shell '+(!sidebar?'collapsed':'')}>
    {sidebar&&<aside className="sidebar"><div className="brand"><span className="brandmark">Y</span><span>YCore<small>文档工作台</small></span><button className="icon" aria-label="隐藏侧栏" onClick={()=>setSidebar(false)}><PanelLeftClose size={18}/></button></div>
      <button className="new-session" disabled={running} onClick={create}><Plus size={18}/> 新建会话</button><div className="section-label">最近会话</div>
      <nav>{sessions.map(s=><button key={s.id} disabled={running} className={'session '+(active?.id===s.id?'selected':'')} onClick={()=>select(s.id)}><MessageSquare size={16}/><span>{s.title||'新的文档会话'}</span></button>)}</nav>
      <div className="sidebar-footer"><span className="local-badge">本地运行</span><p>文档保留在 Microsoft Word 中</p><button onClick={()=>{setProvider(status.provider||'');setModel(status.model||'');setBaseUrl(status.baseUrl||'');setSettings(true)}}><Settings size={17}/> 模型与连接设置</button></div></aside>}
    <main><header>{!sidebar&&<button className="icon" aria-label="显示侧栏" onClick={()=>setSidebar(true)}><PanelLeftClose size={19}/></button>}<div><span className="eyebrow">WORKSPACE</span><h1>{active?.title||'文档协作空间'}</h1></div><span className="model-badge">{status.model||'尚未配置模型'}</span></header>
      <div className="document-bar"><FileText size={21}/><div className="document-control"><label htmlFor="document">当前文档</label><select id="document" disabled={!active||running} value={active?.documentId||''} onChange={e=>bind(e.target.value)}><option value="">{active?.documentName&&!active.documentId?'请重新绑定：'+active.documentName:active?'选择已打开的 Word 文档':'创建会话后绑定文档'}</option>{documents.map(d=><option key={d.document_id} value={d.document_id}>{d.name}{d.saved?'':' · 未保存'}</option>)}</select></div>{doc&&<span className="save-status">{doc.saved?'已保存':'含未保存修改'}</span>}<button className="icon" title="刷新打开的文档" aria-label="刷新打开的文档" onClick={refreshDocs}><RefreshCw size={17}/></button></div>
      {error&&<div role="alert" className="error"><AlertCircle size={17}/><span>{error}</span><button className="icon" aria-label="关闭提示" onClick={()=>setError('')}><X size={16}/></button></div>}
      <div className="context-actions"><button disabled={!doc||contextBusy||running} onClick={()=>inspect('selection')}>读取选区</button><button disabled={!doc||contextBusy||running} onClick={()=>inspect('body')}>预览正文</button><button disabled={!doc||contextBusy||running} onClick={()=>inspect('checks')}>检查标题层级</button>{contextBusy&&<span>正在读取…</span>}</div>
      {context&&<aside className="document-context"><div><strong>{context.view==='selection'?'当前选区':context.view==='body'?'正文预览':'标题层级检查'}</strong><button aria-label="关闭文档预览" onClick={()=>setContext(null)}><X size={16}/></button></div>{context.view==='checks'?<><p>已检查正文标题层级；未进行视觉版式或科研内容审查。</p>{context.findings?.length?context.findings.map((f:any,i:number)=><p key={i}>第 {f.paragraph} 段：{f.message}</p>):<p>未发现标题层级跳级。</p>}<p>批注 {context.comment_count} 条 · 修订 {context.revision_count} 条</p></>:<><pre>{context.text||'（空选区）'}</pre><small>{context.truncated?'仅显示前 10000 个 Word 字符。':'当前读取范围已显示。'} {context.view==='body'?'不包含页眉、页脚和脚注。':''}</small></>}</aside>}
      <section className="conversation">{!active?.messages.length&&!running?<div className="welcome"><div className="welcome-icon"><FileSearch size={32}/></div><span className="eyebrow">与文档一起思考</span><h2>把精力留给内容。</h2><p>打开 Word，选择文档，然后开始对话。<br/>从理解一段文字，到完成一次有依据的修改。</p><div className="suggestions">{['总结我当前选中的内容','梳理这份文档的结构','将选中段落润色为学术表达'].map(text=><button key={text} onClick={()=>setDraft(text)}>{text}</button>)}</div></div>:<div className="messages">{active?.messages.map((m,i)=><article key={i} className={'message '+m.role}><div className="avatar">{m.role==='user'?'你':'Y'}</div><div><strong>{m.role==='user'?'你':'YCore'}</strong><div className="message-text">{m.role==='assistant'?<Markdown text={m.content}/>:m.content}</div></div></article>)}{activity.length>0&&<details className="activity" open={running}><summary>执行过程 · {activity.filter(e=>e.type==='tool.started').length} 次工具调用</summary>{activity.map(e=><div key={e.id}>{e.type==='tool.completed'?<Check size={14}/>:<span className="activity-dot"/>}<span>{e.data.name?toolLabel(e.data.name):'开始处理'}{e.type==='tool.completed'?' · 已返回':''}</span>{e.data.error&&<span>{e.data.error}</span>}</div>)}</details>}{answer&&<article className="message assistant"><div className="avatar">Y</div><div><strong>YCore</strong><div className="message-text"><Markdown text={answer}/></div></div></article>}<div ref={bottom}/></div>}</section>
      <footer className="composer-area">{approval&&<div className="approval"><strong>允许修改文档？</strong><p>{doc?.name||'当前绑定文档'} · {toolLabel(approval.name)}</p>
        {typeof approval.arguments.expected_text==='string'&&<div className="change-preview"><span>原文</span><pre>{approval.arguments.expected_text||'（空插入点）'}</pre></div>}
        {typeof approval.arguments.text==='string'&&<div className="change-preview"><span>新内容</span><pre>{approval.arguments.text}</pre></div>}
        {approval.arguments.style&&<p>应用样式：{approval.arguments.style}</p>}
        {approval.arguments.output_path&&<p>输出文件：{approval.arguments.output_path}</p>}
        {approval.arguments.action&&<p>修订处理：{approval.arguments.action==='accept'?'接受':'拒绝'}</p>}
        <details><summary>操作详情</summary><pre>{JSON.stringify(approval.arguments,null,2)}</pre></details><div><button onClick={()=>decide(false)}>拒绝</button><button className="primary" onClick={()=>decide(true)}>允许本次操作</button></div></div>}<div className="composer"><textarea aria-label="发送给 YCore 的消息" placeholder="描述你的要求，或先在 Word 中选择一段内容…" value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/><div className="composer-bottom"><span>{doc?doc.name:'可以先选择文档，再开始工作'}</span>{stopping&&<span role="status">正在停止，等待已发出的操作返回…</span>}{running?<button disabled={stopping} className="send stop" aria-label="停止任务" onClick={()=>api('/runs/'+runId+'/stop','POST',{}).catch(report)}><Square size={17}/></button>:<button className="send" aria-label="发送消息" disabled={!draft.trim()} onClick={send}><Send size={18}/></button>}</div></div><p className="composer-hint">Enter 发送 · Shift + Enter 换行 · 修改仍可在 Word 中审阅</p></footer>
    </main>{settings&&<div className="modal-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="settings-title" className="modal"><button className="icon close" aria-label="关闭设置" onClick={()=>setSettings(false)}><X/></button><h2 id="settings-title">模型与连接</h2><p>凭据保存在本机后端，不会返回浏览器。</p><label>Provider<input value={provider} onChange={e=>setProvider(e.target.value)} placeholder="例如 anthropic / openai"/></label><label>模型 ID<input value={model} onChange={e=>setModel(e.target.value)} placeholder="输入该 Provider 的模型 ID"/></label><label>兼容接口地址（可选）<input value={baseUrl} onChange={e=>setBaseUrl(e.target.value)} placeholder="例如 https://api.deepseek.com"/></label><label>API Key<input type="password" autoComplete="new-password" value={key} onChange={e=>setKey(e.target.value)} placeholder="留空保留已有凭据"/></label><button className="primary" onClick={saveSettings}>保存设置</button></section></div>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>);
