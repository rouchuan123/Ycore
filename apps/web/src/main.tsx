import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {FileText, Plus, Settings, RefreshCw, Send, Square, PanelLeftClose, Check, AlertCircle, MessageSquare, X, FileSearch, Trash2,Paperclip,Download} from 'lucide-react';
import './style.css';
import {Markdown} from './Markdown';
import {ModelSettings} from './ModelSettings';
import {ContextStats} from './ContextStats';

type Session = {id:string; title:string; editMode?:'review'|'direct'; fullAccess?:boolean; documentId?:string; documentName?:string; lastRun?:{status:string;error?:string}; requirements?:Requirements; messages:Message[]};
type Requirements={id:string;name:string};
type Message = {role:string; content:string; download?:{id:string;name:string}};
type Document = {document_id:string; name:string; path:string|null; saved:boolean; read_only:boolean; visible?:boolean};
type RunEvent = {id:number; type:string; data:any};
async function api(path:string, method='GET', body?:unknown) {
  const response=await fetch('/api'+path,{method,headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json(); if(!response.ok) throw new Error(data.error?.message||data.message||'请求失败'); return data;
}

function toolLabel(name:string){return ({word_read_format_map:'定位排版范围',word_read_format_differences:'查看排版差异',word_read_page_numbers:'检查页码',word_set_page_numbers:'设置页码',word_audit_format:'按规范审查排版',word_apply_format_plan:'应用排版差异',word_read_structure:'读取文档结构',word_prepare_format_batch:'准备批量排版',word_inspect_format_batch:'核对批量范围',word_apply_format_batch:'批量设置格式',word_search_content:'检索文档',word_read_section:'读取章节',context_plan_review:'规划全文检查',context_record_review:'记录章节分析',context_review_status:'核对全文覆盖',context_task_state:'记录任务进度',context_read_evidence:'展开历史证据',context_resume_review:'恢复全文检查',word_read_page_layout:'读取页面设置',word_set_page_margins:'设置页边距',word_set_paragraph_spacing:'设置行距与段间距',word_read_header_footer:'读取页眉页脚',word_set_header_footer:'设置页眉页脚',word_insert_image:'插入图片',word_list_tables_of_contents:'读取目录',word_update_table_of_contents:'更新目录',word_edit_table_structure:'增删表格行列',word_merge_table_cells:'合并单元格',word_replace_text:'替换文字',word_insert_text:'插入文字',word_delete_range:'删除文字',word_find_text:'定位原文',word_read_content:'读取正文',word_get_document_info:'读取文档状态',word_get_selection:'读取当前选区',word_apply_style:'应用样式',word_set_format:'设置格式',word_add_comment:'添加批注',word_insert_table:'插入表格',word_save_document:'保存文档',word_export_pdf:'导出 PDF',word_review_revisions:'处理修订'} as Record<string,string>)[name]||name}

function App(){
  const [sessions,setSessions]=useState<Session[]>([]),[active,setActive]=useState<Session|null>(null);
  const [documents,setDocuments]=useState<Document[]>([]),[draft,setDraft]=useState('');
  const [error,setError]=useState(''),[status,setStatus]=useState<any>({}),[running,setRunning]=useState(false);
  const [events,setEvents]=useState<RunEvent[]>([]),[answer,setAnswer]=useState('');
  const [metrics,setMetrics]=useState<any>(null),[task,setTask]=useState<any>(null);
  const [context,setContext]=useState<any>(null),[contextBusy,setContextBusy]=useState(false);
  useEffect(()=>{let alive=true;setMetrics(null);setTask(null);if(active?.id)void api('/sessions/'+active.id+'/context-state').then(c=>{if(alive){setMetrics(c.metrics);setTask(c.task)}}).catch(()=>{});return()=>{alive=false}},[active?.id]);
  const [settings,setSettings]=useState(false),[sidebar,setSidebar]=useState(()=>window.innerWidth>600);
  const [approval,setApproval]=useState<any>(null),[runId,setRunId]=useState('');
  const stream=useRef<EventSource|null>(null),bottom=useRef<HTMLDivElement>(null);
  const lastEvent=useRef(0);
  const recoveryTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const sending=useRef(false);
  const [stopping,setStopping]=useState(false);
  const [editMode,setEditMode]=useState<'review'|'direct'>('review');
  const [fullAccess,setFullAccess]=useState(false);
  const [deleting,setDeleting]=useState<string|null>(null);
  async function removeSession(session:Session){
    if(running||deleting||sending.current)return;
    if(!window.confirm(`删除会话“${session.title||'新的文档会话'}”？聊天记录将被删除，Word 文档不受影响。`))return;
    setDeleting(session.id);
    try{
      await api('/sessions/'+session.id,'DELETE');
      const remaining=sessions.filter(s=>s.id!==session.id);setSessions(remaining);
      if(active?.id===session.id){
        stream.current?.close();stream.current=null;
        if(recoveryTimer.current)clearTimeout(recoveryTimer.current);
        setActive(null);setEvents([]);setAnswer('');setContext(null);setApproval(null);setDraft('');setRunId('');setError('');
        if(remaining.length)await select(remaining[0].id);
      }
    }catch(e){report(e)}finally{setDeleting(null)}
  }
  const report=(e:unknown)=>setError(e instanceof Error?e.message:String(e));
  async function refresh(){try{const [s,t]=await Promise.all([api('/sessions'),api('/status')]);setSessions(s.sessions);setStatus(t);if(!active&&s.sessions.length)await select(s.sessions[0].id);}catch(e){report(e)}}
  async function refreshDocs(){try{const d=await api('/documents');setDocuments(d.documents||[])}catch(e){report(e)}}
  async function select(id:string){if(running)return;try{const s=await api('/sessions/'+id);setActive(s);setMetrics(null);setTask(null);setEditMode(s.editMode??'review');setFullAccess(s.fullAccess===true);setContext(null);setEvents([]);setAnswer('');setApproval(null);setError(s.lastRun?.status==='interrupted'?s.lastRun.error||'上次任务中断，请检查 Word':'' );if(s.activeRun)connect(s.activeRun,s.id);}catch(e){report(e)}}
  async function create(){if(running||deleting)return;try{const s=await api('/sessions','POST',{});setSessions(v=>[s,...v]);setActive(s);setEditMode('review');setMetrics(null);setTask(null);setFullAccess(false);setEvents([]);setAnswer('')}catch(e){report(e)}}
  useEffect(()=>{void refresh();void refreshDocs();return()=>{stream.current?.close();if(recoveryTimer.current)clearTimeout(recoveryTimer.current)}},[]);
  useEffect(()=>{bottom.current?.scrollIntoView({behavior:'smooth'})},[answer,events.length,active?.messages.length]);
  function connect(id:string,sessionId:string){stream.current?.close();if(recoveryTimer.current)clearTimeout(recoveryTimer.current);setStopping(false);lastEvent.current=0;setRunId(id);setRunning(true);const source=new EventSource('/api/runs/'+id+'/events');stream.current=source;
    source.onmessage=async event=>{if(stream.current!==source)return;const entry:RunEvent=JSON.parse(event.data);if(entry.id<=lastEvent.current)return;lastEvent.current=entry.id;setEvents(v=>[...v,entry]);
      if(entry.type==='run.stopping')setStopping(true);
      if(entry.type==='context.metrics')setMetrics(entry.data);
      if(entry.type==='context.task')setTask(entry.data);
      if(entry.type==='assistant.delta')setAnswer(v=>v+entry.data.text);
      if(entry.type==='approval.requested')setApproval(entry.data);
      if(entry.type==='approval.resolved')setApproval((current:any)=>current?.id===entry.data.id?null:current);
      if(['run.completed','run.failed','run.stopped'].includes(entry.type)){source.close();setRunning(false);setStopping(false);setApproval(null);void refreshDocs();if(recoveryTimer.current)clearTimeout(recoveryTimer.current);if(entry.data.error)setError(entry.data.error);try{const s=await api('/sessions/'+entry.data.sessionId);setActive(s);setAnswer('');setSessions(v=>v.map(x=>x.id===s.id?s:x));}catch(e){report(e)}}};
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
  const [uploading,setUploading]=useState(false);
  async function changeRequirements(file?:File){
    if(running||uploading||deleting||(!active&&!file))return;
    setUploading(true);setError('');
    try{
      let current=active;
      if(!current){
        current=await api('/sessions','POST',{});
        setSessions(items=>[current!,...items]);setActive(current);
      }
      const path='/sessions/'+current!.id+'/requirements';
      let requirements:Requirements|undefined;
      if(file){
        if(file.size>4*1024*1024)throw new Error('排版要求文件最多 4 MB');
        const encoded=await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();
          reader.onerror=()=>reject(new Error('无法读取文件'));
          reader.onload=()=>resolve(String(reader.result).split(',',2)[1]);
          reader.readAsDataURL(file);
        });
        requirements=await api(path,'PUT',{name:file.name,encoded});
      }else await api(path,'DELETE');
      setActive(previous=>previous?.id===current!.id?{...previous,requirements}:previous);
    }catch(error){report(error)}finally{setUploading(false)}
  }
  async function send(text=draft,formatRequested=false){
    if(!text.trim()||running||deleting||uploading||sending.current)return;
    sending.current=true;
    try{
      setError('');
      let s=active;
      if(!s){s=await api('/sessions','POST',{});setSessions(v=>[s!,...v])}
      const result=await api('/sessions/'+s!.id+'/messages','POST',{text,editMode,fullAccess,formatRequested});
      setActive({...s!,messages:[...s!.messages,{role:'user',content:text}]});
      setDraft('');setMetrics(null);setTask(null);setEvents([]);setAnswer('');connect(result.runId,s!.id);
    }catch(e){report(e)}finally{sending.current=false}
  }
  async function inspect(view:'selection'|'body'|'checks'){if(!active)return;setContextBusy(true);try{const result=await api('/sessions/'+active.id+'/document-context?view='+view);setContext({...result,view});setError('')}catch(e){report(e)}finally{setContextBusy(false)}}
  async function bind(documentId:string){if(!active)return;try{setActive(await api('/sessions/'+active.id+'/document','PUT',{documentId:documentId||null}));setContext(null)}catch(e){report(e)}}
  async function decide(approved:boolean){try{await api('/approvals/'+approval.id,'POST',{approved});setApproval(null)}catch(e){report(e)}}
  const doc=documents.find(d=>d.document_id===active?.documentId);
  const activity=events.filter(e=>e.type.startsWith('tool.')||e.type==='run.started');
  return <div className={'shell '+(!sidebar?'collapsed':'')}>
    {sidebar&&<aside className="sidebar"><div className="brand"><span className="brandmark">Y</span><span>YCore<small>文档工作台</small></span><button className="icon" aria-label="隐藏侧栏" onClick={()=>setSidebar(false)}><PanelLeftClose size={18}/></button></div>
      <button className="new-session" disabled={running||uploading||!!deleting} onClick={create}><Plus size={18}/> 新建会话</button><div className="section-label">最近会话</div>
      <nav aria-label="最近会话">{sessions.map(s=><div key={s.id} className={'session-row '+(active?.id===s.id?'selected':'')}><button disabled={running||uploading||!!deleting} className="session" title={s.title||'新的文档会话'} aria-current={active?.id===s.id?'page':undefined} onClick={()=>select(s.id)}><MessageSquare size={16}/><span>{s.title||'新的文档会话'}</span></button><button className="session-delete" disabled={running||!!deleting} aria-label={'删除会话：'+(s.title||'新的文档会话')} title="删除会话" onClick={()=>removeSession(s)}><Trash2 size={16}/></button></div>)}</nav>
      <div className="sidebar-footer"><span className="local-badge">本地运行</span><p>文档保留在 Microsoft Word 中</p><button onClick={()=>setSettings(true)}><Settings size={17}/> 模型与连接设置</button></div></aside>}
    <main><header>{!sidebar&&<button className="icon" aria-label="显示侧栏" onClick={()=>setSidebar(true)}><PanelLeftClose size={19}/></button>}<div><span className="eyebrow">WORKSPACE</span><h1>{active?.title||'文档协作空间'}</h1></div><span className="model-badge">{status.model||'尚未配置模型'}</span></header>
      <div className="document-bar"><FileText size={21}/><div className="document-control"><label htmlFor="document">当前文档</label><select id="document" disabled={!active||running||uploading||!!deleting} value={active?.documentId||''} onChange={e=>bind(e.target.value)}><option value="">{active?.documentName&&!active.documentId?'请重新绑定：'+active.documentName:active?'选择已打开的 Word 文档':'创建会话后绑定文档'}</option>{documents.filter(d=>d.visible!==false).map(d=><option key={d.document_id} value={d.document_id}>{d.name}{!d.path?' · 未保存到磁盘':d.saved?'':' · 有未保存修改'}</option>)}</select></div>{doc&&<span className="save-status" title={doc.path??'尚未保存到磁盘'}>{!doc.path?'尚未保存到磁盘':doc.saved?'已保存':'含未保存修改'}</span>}<button className="icon" title="刷新打开的文档" aria-label="刷新打开的文档" onClick={refreshDocs}><RefreshCw size={17}/></button></div>
      {error&&<div role="alert" className="error"><AlertCircle size={17}/><span>{error}</span><button className="icon" aria-label="关闭提示" onClick={()=>setError('')}><X size={16}/></button></div>}
      <div className="context-actions"><button disabled={!doc||contextBusy||running} onClick={()=>inspect('selection')}>读取选区</button><button disabled={!doc||contextBusy||running} onClick={()=>inspect('body')}>预览正文</button><button disabled={!doc||contextBusy||running} onClick={()=>inspect('checks')}>检查标题层级</button>{contextBusy&&<span>正在读取…</span>}</div>
      {context&&<aside className="document-context"><div><strong>{context.view==='selection'?'当前选区':context.view==='body'?'正文预览':'标题层级检查'}</strong><button aria-label="关闭文档预览" onClick={()=>setContext(null)}><X size={16}/></button></div>{context.view==='checks'?<><p>已检查正文标题层级；未进行视觉版式或科研内容审查。</p>{context.findings?.length?context.findings.map((f:any,i:number)=><p key={i}>第 {f.paragraph} 段：{f.message}</p>):<p>未发现标题层级跳级。</p>}<p>批注 {context.comment_count} 条 · 修订 {context.revision_count} 条</p></>:<><pre>{context.text||'（空选区）'}</pre><small>{context.truncated?'仅显示前 10000 个 Word 字符。':'当前读取范围已显示。'} {context.view==='body'?'不包含页眉、页脚和脚注。':''}</small></>}</aside>}
      <section className="conversation">{!active?.messages.length&&!running?<div className="welcome"><div className="welcome-icon"><FileSearch size={32}/></div><span className="eyebrow">与文档一起思考</span><h2>把精力留给内容。</h2><p>打开 Word，选择文档，然后开始对话。<br/>从理解一段文字，到完成一次有依据的修改。</p><div className="suggestions">{['总结我当前选中的内容','梳理这份文档的结构','将选中段落润色为学术表达'].map(text=><button key={text} onClick={()=>setDraft(text)}>{text}</button>)}</div></div>:<div className="messages">{active?.messages.map((m,i)=><article key={i} className={'message '+m.role}><div className="avatar">{m.role==='user'?'你':'Y'}</div><div><strong>{m.role==='user'?'你':'YCore'}</strong><div className="message-text">{m.role==='assistant'?<Markdown text={m.content}/>:m.content}
      {m.download&&<a className="document-download" href={'/api/sessions/'+active?.id+'/downloads/'+m.download.id} download={m.download.name}><Download size={16}/> 下载 {m.download.name}</a>}</div></div></article>)}{activity.length>0&&<details className="activity" open={running}><summary>执行过程 · {activity.filter(e=>e.type==='tool.started').length} 次工具调用</summary>{activity.map(e=><div key={e.id}>{e.type==='tool.completed'?<Check size={14}/>:<span className="activity-dot"/>}<span>{e.data.name?toolLabel(e.data.name):'开始处理'}{e.type==='tool.completed'?' · 已返回':''}</span>{e.data.error&&<span>{e.data.error}</span>}</div>)}</details>}{answer&&<article className="message assistant"><div className="avatar">Y</div><div><strong>YCore</strong><div className="message-text"><Markdown text={answer}/></div></div></article>}<div ref={bottom}/></div>}</section>
      <footer className="composer-area">
      <div className="requirements-bar">
        <label className="requirements-picker"><Paperclip size={16}/> {active?.requirements?'更换排版要求':'上传排版要求'}
          <input aria-label="上传排版要求" type="file" accept=".docx,.txt,.md" disabled={running||uploading||!!deleting} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void changeRequirements(file)}}/>
        </label>
        {uploading&&<span role="status">正在读取文件…</span>}
        {active?.requirements&&<><span className="requirements-name" title={active.requirements.name}>{active.requirements.name}</span>
          <button className="icon" aria-label="移除排版要求" disabled={running||uploading||!!deleting} onClick={()=>void changeRequirements()}><X size={16}/></button>
          <button disabled={!doc||running||uploading||!!deleting} onClick={()=>void send('请按上传的排版规范审查当前文档，修改可处理的排版差异，并列出需要我决定或复核的项目。',true)}>按规范检查并修改</button></>}
      </div><ContextStats metrics={metrics} task={task}/>{approval&&<div className="approval"><strong>允许修改文档？</strong><p>{doc?.name||'当前绑定文档'} · {toolLabel(approval.name)}</p>
        {typeof approval.arguments.expected_text==='string'&&<div className="change-preview"><span>原文</span><pre>{approval.arguments.expected_text||'（空插入点）'}</pre></div>}
        {typeof approval.arguments.text==='string'&&<div className="change-preview"><span>新内容</span><pre>{approval.arguments.text}</pre></div>}
        {approval.arguments.style&&<p>应用样式：{approval.arguments.style}</p>}
        {approval.arguments.batch_preview&&<div className="change-preview"><span>批量修改 {approval.arguments.batch_preview.count} 段</span><pre>{JSON.stringify(approval.arguments.batch_preview.properties,null,2)}</pre><ul>{approval.arguments.batch_preview.targets.map((t:any)=><li key={t.index}>第 {t.index} 段（{t.start}–{t.end}）：{t.preview}</li>)}</ul></div>}
        {approval.arguments.format_preview&&<div className="change-preview"><span>将调整 {approval.arguments.format_preview.change_count} 个段落或分节</span><ul>{approval.arguments.format_preview.groups.map((group:any,index:number)=><li key={index}>{group.label} · 修改 {group.change_count} 处 · 人工复核 {group.manual_count} 处</li>)}</ul></div>}
        {approval.arguments.output_path&&<p>输出文件：{approval.arguments.output_path}</p>}
        {approval.arguments.action&&<p>修订处理：{approval.arguments.action==='accept'?'接受':'拒绝'}</p>}
        <details><summary>操作详情</summary><pre>{JSON.stringify(approval.arguments,null,2)}</pre></details><div><button onClick={()=>decide(false)}>拒绝</button><button className="primary" onClick={()=>decide(true)}>允许本次操作</button></div></div>}<div className="composer"><div className="composer-input"><textarea aria-label="发送给 YCore 的消息" placeholder="描述你的要求，或先在 Word 中选择一段内容…" value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/></div><div className="composer-bottom"><div className="composer-options"><label className="edit-mode"><input type="checkbox" aria-label="修订模式" disabled={running||!!deleting} checked={editMode==='review'} onChange={e=>setEditMode(e.target.checked?'review':'direct')}/>修订模式</label><label className="edit-mode" title="自动允许工具操作，不再逐次确认"><input type="checkbox" aria-label="完全访问权限" disabled={running||!!deleting} checked={fullAccess} onChange={e=>setFullAccess(e.target.checked)}/>完全访问权限</label></div>{stopping&&<span role="status">正在停止，等待已发出的操作返回…</span>}{running?<button disabled={stopping} className="send stop" aria-label="停止任务" onClick={()=>api('/runs/'+runId+'/stop','POST',{}).catch(report)}><Square size={17}/></button>:<button className="send" aria-label="发送消息" disabled={!draft.trim()||uploading||!!deleting} onClick={()=>void send()}><Send size={18}/></button>}</div></div><p className="composer-hint">Enter 发送 · Shift + Enter 换行 · {editMode==='review'?'修改后在 Word 中接受或拒绝':'在独立副本中编辑，完成后可下载 DOCX'}</p></footer>
    </main>{settings&&<ModelSettings current={status} onClose={()=>setSettings(false)} onSaved={()=>void refresh()}/>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>);
