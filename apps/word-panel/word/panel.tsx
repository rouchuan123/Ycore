import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Trash2,SquarePen,Settings,Plus,ChevronDown,ChevronRight,ArrowUp,ArrowDown,Square,Paperclip,Check,X,Sparkles,ArrowUpLeft,ArrowLeft} from 'lucide-react';
import {Markdown} from '../src/Markdown';
import {ModelSettings} from '../src/ModelSettings';
import {ThemePref} from '../src/SettingsWindow';
import {call,activities} from '../src/wordBridge';
import '../src/style.css';
import './panel.css';

type Line={role:'user'|'assistant';content:string;steps?:string[];seconds?:number;error?:string};
type History={id:string;title:string;messages:Line[]};
type Choice={provider:string;model:string;levels?:string[];defaultLevel?:string};
type Info={sessions:(Omit<History,'messages'>&{updated?:number})[];models:Choice[];current:Choice;skills:string[]};
type Approval={id:string;offerCopy?:boolean;notice?:string;confirm?:string;title:string;before?:string;after?:string;items?:{before:string;after:string}[]};
const blank=():History=>({id:crypto.randomUUID(),title:'新聊天',messages:[]});
const suggestions=['梳理当前章节的逻辑主线','润色选中文字，保留术语和引文','检查全文的格式一致性'];
const accessLabels={ask:'请求批准',full:'完全访问权限'};
const defaults={access:'ask' as keyof typeof accessLabels,track:false,theme:'system' as ThemePref,zoom:100,instructions:'',level:'',levelModel:''};

const summarize=(text:string)=>{
  const summary=text.replace(/^请(?:你)?(?:帮我)?|^帮我/,'').replace(/\s+/g,' ').split(/[，。；！？]/)[0].trim()||text;
  return Array.from(summary).slice(0,22).join('');
};
type Mentions={items:{start:number;label:string;kind:string}[];next:number};
function Panel(){
  const [info,setInfo]=useState<Info>({sessions:[],models:[],current:{model:'',provider:''},skills:[]});
  const [chat,setChat]=useState(blank);
  const [mentions,setMentions]=useState<Mentions>();
  const [menu,setMenu]=useState('');
  const [deleting,setDeleting]=useState('');
  const [effortStatus,setEffortStatus]=useState('');
  const modelKey=JSON.stringify([info.current.provider,info.current.model]);
  useEffect(()=>{
    if(menu!=='history')setDeleting('');
    if(menu!=='models'||!info.current.model)return;
    let active=true;
    setEffortStatus('正在读取思考强度…');
    void call('efforts').then(result=>{
      if(!active)return;
      setEffortStatus('');
      setInfo(prev=>prev.current.provider===result.provider&&prev.current.model===result.model
        ?{...prev,current:{...prev.current,...result}}:prev);
    }).catch(()=>{if(active)setEffortStatus('暂时无法刷新，使用已有配置')});
    return ()=>{active=false};
  },[menu,modelKey]);
  const [draft,setDraft]=useState('');
  const [file,setFile]=useState<File>();
  const [onlyStyles,setOnlyStyles]=useState(false);
  const styleRequest=/(?:只|仅)提取.{0,8}(格式|样式)|(?:只用|仅使用)格式|不(?:要|得)?(?:读取|发送|上传|传递).{0,6}正文|不要正文/.test(draft);
  const stylesOnly=!!file&&/\.docx$/i.test(file.name)&&(onlyStyles||styleRequest);
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState('');
  const [error,setError]=useState('');
  const [approval,setApproval]=useState<Approval>();
  const [indices,setIndices]=useState<number[]>([]);
  const [settings,setSettings]=useState(false);
  const [p,setP]=useState<typeof defaults>(()=>{
    const saved=JSON.parse(localStorage.getItem('panel')||'{}');
    const {control,auto,autoPreferenceVersion,access,...other}=saved;
    const full=access==='full'||(!access&&control===true&&autoPreferenceVersion===1&&auto===true);
    return {...defaults,...other,access:full?'full':'ask'};
  });
  const level=p.levelModel===modelKey&&info.current.levels?.includes(p.level)?p.level:info.current.defaultLevel;
  const input=useRef<HTMLTextAreaElement>(null);
  const flow=useRef<HTMLDivElement>(null);
  const [away,setAway]=useState(false);
  const run=useRef('');
  const report=(e:unknown)=>setError(e instanceof Error?e.message:'操作失败');
  const reload=()=>call('init').then(data=>{setInfo(data);setError('')}).catch(report);
  useEffect(()=>{
    void reload();
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')setMenu('')};
    window.addEventListener('keydown',escape);
    const listen=(event:Event)=>{
      const e=(event as CustomEvent).detail;
      if(e.run!==run.current)return;
      if(e.type==='progress')setProgress(e.text);
      else if(e.type==='end'||e.type==='step'||e.type==='approve')setProgress('');
      if(e.type==='approve'){setApproval(e.approval);setIndices(e.approval.items?.map((_:unknown,i:number)=>i)??[])}
      if(e.type==='step'||e.type==='delta'||e.type==='end'){
        setChat(c=>{
          const last={...c.messages.at(-1)!};
          if(e.type==='step' && last.steps?.at(-1)!==e.text)last.steps=[...last.steps||[],e.text];
          if(e.type==='delta')last.content+=e.text;
          if(e.type==='end'){last.seconds=e.seconds;last.error=e.error}
          return {...c,messages:[...c.messages.slice(0,-1),last]};
        });
      }
      if(e.type==='end'){
        setBusy(false);setApproval(undefined);run.current='';
        
        void call('init').then(setInfo).catch(report);
      }
    };
    activities.addEventListener('run',listen);
    return ()=>{activities.removeEventListener('run',listen);window.removeEventListener('keydown',escape)};
  },[]);
  useEffect(()=>{
    localStorage.setItem('panel',JSON.stringify(p));
    document.documentElement.dataset.theme=p.theme==='system'?(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'):p.theme;
    document.documentElement.style.zoom=String(p.zoom/100);
  },[p]);
  useEffect(()=>{if(!away&&flow.current)flow.current.scrollTop=flow.current.scrollHeight},[chat,away,approval,error]);
  useEffect(()=>{
    const field=input.current!;
    const fit=()=>{
      field.placeholder=field.clientWidth<255?'输入消息，@ 引用':'有问题，随便问。输入 @ 添加上下文';
      field.style.height='auto';
      field.style.height=Math.min(field.scrollHeight,165)+'px';
      field.style.overflowY=field.scrollHeight>165?'auto':'hidden';
    };
    fit();
    window.addEventListener('resize',fit);
    return ()=>window.removeEventListener('resize',fit);
  },[draft,p.zoom]);
  function attach(f?:File){
    if(!f)return;
    if(!/\.(md|txt|docx)$/i.test(f.name)||f.size>4194304){setError('请上传不超过 4 MB 的 DOCX、Markdown 或 TXT 文件');return}
    setOnlyStyles(false);setFile(f);setMenu('');setError('');
  }
  async function send(value=draft){
    const text=value.trim();
    if(!text||busy||run.current)return;
    if(!info.current.model){setSettings(true);return}
    run.current=crypto.randomUUID();
    setBusy(true);setError('');setMenu('');setAway(false);
    try{
      const attachment=file?{name:file.name,stylesOnly,base64:await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);
      })}:undefined;
      const title=chat.messages.length?chat.title:summarize(text);
      setChat(c=>({...c,title,messages:[...c.messages,{role:'user',content:text},{role:'assistant',content:''}]}));
      await call('send',{run:run.current,session:chat.id,title,text,attachment,preferences:{...p,level,control:true,auto:p.access==='full'}});
      setDraft('');setFile(undefined);
    }catch(e){setBusy(false);run.current='';setChat(chat);report(e);void call('init').then(setInfo).catch(report)}
  }
  async function removeHistory(id:string){
    setBusy(true);
    try{
      const result=await call('deleteHistory',{id});
      if(chat.id===id){setChat(blank());setAway(false)}
      setInfo(prev=>({...prev,sessions:prev.sessions.filter(c=>c.id!==id)}));
      setDeleting('');
      await reload();
      if(result.partial){setMenu('');setError('聊天已删除，部分本地缓存未能清理。')}
    }catch(e){setMenu('');report(e)}
    finally{setBusy(false)}
  }
  function change(c:History){setChat(c);setDraft('');setFile(undefined);setAway(false);setError('');setMenu('')}
  const toggle=(name:string)=>setMenu(current=>current===name?'':name);
  const insert=(name:string)=>{setDraft(d=>d.replace(/@$/,'')+'@'+name+' ');setMenu('');input.current?.focus()};
  const openSettings=()=>{setMenu('');setSettings(true)};
  function decide(approved:boolean,formatCopy=false){
    if(approval)void call('decide',{id:approval.id,approved,indices,formatCopy}).then(()=>setApproval(current=>current?.id===approval.id?undefined:current)).catch(report);
  }
  async function browse(start:number){
    if(busy)return;
    setMenu('mentions');setMentions(undefined);
    try{setMentions(await call('mentions',{control:true,start}))}
    catch(e){report(e);setMenu('')}
  }
  const atBottom=['plus','models','context','skills','mentions'].includes(menu);
  return <div className="wp" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();attach(e.dataTransfer.files[0])}}>
    <header><span>{chat.title}</span>
      <button title="新建聊天" disabled={busy} onClick={()=>change(blank())}><SquarePen/></button>
      <button title="设置" onClick={()=>toggle('settings')}><Settings/></button>
    </header>
    <div className="wp-flow" ref={flow} onScroll={e=>{const t=e.currentTarget;setAway(t.scrollHeight-t.scrollTop-t.clientHeight>60)}}>
      {!chat.messages.length&&<div className="wp-empty">
        <img src={new URL('../../../assets/YCore.svg',import.meta.url).href} width={56} height={56} alt="YCore"/>
        <section><strong>推荐</strong>{suggestions.map(s=><button key={s} onClick={()=>{setDraft(s);input.current?.focus()}}><ArrowUpLeft/>{s}</button>)}</section>
      </div>}
      {chat.messages.map((m,i)=>m.role==='user'?<div className="wp-user" key={i}>{m.content}</div>:<article key={i}>
        <div className="wp-steps">{m.steps?.map((s,k)=><div key={k}>{s}</div>)}
          {m.seconds!=null&&m.seconds>0&&<div>用时 {m.seconds} 秒</div>}
          {busy&&i===chat.messages.length-1&&!m.content&&!approval&&<div className="wp-running">{progress||(m.steps?.length?'处理中…':'思考中…')}</div>}
        </div>
        {m.error?<div role="alert">{m.error}</div>:<Markdown text={m.content}/>}
      </article>)}
      {approval&&<aside><strong>{approval.title}</strong>{approval.notice&&<p>{approval.notice}</p>}{approval.before&&<del>{approval.before}</del>}{approval.after&&<ins>{approval.after}</ins>}
        {approval.items?.map((item,i)=><label key={i}><input type="checkbox" aria-label={'应用第 '+(i+1)+' 处'} checked={indices.includes(i)} onChange={e=>setIndices(e.target.checked?[...indices,i]:indices.filter(k=>k!==i))}/>第 {i+1} 处{item.before&&<del>{item.before}</del>}<ins>{item.after}</ins></label>)}
        <button onClick={()=>decide(false)}>拒绝</button>{approval.offerCopy&&<button onClick={()=>decide(true,true)}>另存排版副本</button>}<button disabled={!!approval.items&&!indices.length} onClick={()=>decide(true)}>{approval.confirm||'应用修改'}</button></aside>}
      {error&&<div role="alert">{error}<button title="重试连接" onClick={reload}>重试连接</button></div>}
    </div>
    <footer>
      {away&&<button className="wp-down" title="回到底部" onClick={()=>setAway(false)}><ArrowDown/></button>}
      {file&&<button className="wp-file" onClick={()=>setFile(undefined)}>{file.name}<X/></button>}
      {file&&/\.docx$/i.test(file.name)&&<label className="wp-styles"><input type="checkbox" checked={stylesOnly} disabled={styleRequest} onChange={e=>setOnlyStyles(e.target.checked)}/>仅提取附件格式，不附带正文</label>}
      <textarea aria-label="消息" ref={input} rows={1} value={draft} placeholder="有问题，随便问。输入 @ 添加上下文" onChange={e=>{setDraft(e.target.value);if(e.target.value.endsWith('@'))setMenu('context');else if(menu==='context')setMenu('')}}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
      <div className="wp-tools">
        <button title="添加" onClick={()=>toggle('plus')}><Plus/></button>
        <button className="wp-model" onClick={()=>toggle('models')}><Sparkles/><span>{info.current.model||'选择模型'}</span><ChevronDown/></button>
        <button className="wp-send" title={busy?'停止':'发送'} disabled={!busy&&!draft.trim()} onClick={()=>busy?void call('stop',{run:run.current}).catch(report):void send()}>{busy?<Square fill="currentColor" size={13}/>:<ArrowUp/>}</button>
      </div>
    </footer>
    {menu&&<><div className="wp-shade" onClick={()=>setMenu('')}/><div className={'wp-pop '+(atBottom?'low':'high')}>
      {menu==='settings'&&<>
        <button disabled={busy} onClick={()=>{setMenu('history');void reload()}}>历史聊天记录<ChevronRight/></button>
        <button onClick={openSettings}>模型与外观<ChevronRight/></button>
        <button onClick={()=>setMenu('instructions')}>自定义指令<ChevronRight/></button>
        <div className="wp-zoom">缩放<button disabled={p.zoom<=80} onClick={()=>setP({...p,zoom:p.zoom-10})}>−</button>{p.zoom}%<button disabled={p.zoom>=140} onClick={()=>setP({...p,zoom:p.zoom+10})}>＋</button></div>
        <hr/>
        <small>文档权限 · v0.3.0</small>
        {(Object.keys(accessLabels) as (keyof typeof accessLabels)[]).map(k=><button key={k} disabled={busy} aria-pressed={p.access===k} onClick={()=>setP({...p,access:k})}>{accessLabels[k]}{p.access===k&&<Check/>}</button>)}
        <small>{p.access==='full'?'可直接修改当前文档。不能记录为修订的操作将直接应用。':'每组修改前先显示预览。'}</small>
        <button role="switch" aria-checked={p.track} disabled={busy} onClick={()=>setP({...p,track:!p.track})}>使用 Word 修订<i/></button>
      </>}
      {menu==='instructions'&&<><button onClick={()=>setMenu('settings')}><ArrowLeft/>返回</button><textarea rows={6} placeholder="写作偏好、术语等" value={p.instructions} onChange={e=>setP({...p,instructions:e.target.value})}/></>}
      {menu==='history'&&<><button onClick={()=>setMenu('settings')}><ArrowLeft/>返回</button><hr/>{info.sessions.map(c=><div key={c.id} className="wp-history">
          <button disabled={busy} title={c.title} onClick={()=>{setBusy(true);void call('history',{id:c.id}).then(messages=>change({...c,messages})).catch(report).finally(()=>setBusy(false))}}><span>{c.title}{c.updated&&<time>{new Date(c.updated).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})}</time>}</span></button>
          {deleting===c.id?<><button disabled={busy} onClick={()=>setDeleting('')}>取消</button><button className="wp-delete" disabled={busy} onClick={()=>void removeHistory(c.id)}>确认删除</button></>
          :<button disabled={busy} className="wp-delete" title="删除聊天" aria-label={'删除聊天 '+c.title} onClick={()=>setDeleting(c.id)}><Trash2/></button>}
        </div>)}{!info.sessions.length&&<small>当前文档还没有聊天记录</small>}</>}
      {menu==='plus'&&<><label><Paperclip/>上传文件<input hidden type="file" accept=".txt,.md,.docx" onChange={e=>attach(e.target.files?.[0])}/></label><button onClick={()=>setMenu('skills')}>技能</button><button onClick={()=>setMenu('instructions')}>自定义指令</button></>}
      {(menu==='context'||menu==='skills')&&(menu==='skills'?info.skills:['选区','当前段落','当前章节','全文','表格','插图','原生公式']).map(s=><button key={s} onClick={()=>insert(s)}>{s}</button>)}
      {menu==='context'&&<>
        <button disabled={busy} onClick={()=>void browse(0)}>选择章节、题注或段落<ChevronRight/></button>
        {file&&<button onClick={()=>insert(file.name)}>附件 · {file.name}</button>}
        <button onClick={()=>setMenu('skills')}>技能<ChevronRight/></button>
      </>}
      {menu==='mentions'&&<>
        <button onClick={()=>setMenu('context')}><ArrowLeft/>返回</button>
        {!mentions?<small>读取文档结构…</small>:<>
          {!mentions.items.length&&<small>没有可选段落</small>}
          {mentions.items.map(m=><button key={m.start} onClick={()=>insert(m.kind+'「'+m.label+'」')}>{m.kind} · {m.label}</button>)}
          {mentions.next>=0&&<button onClick={()=>void browse(mentions.next)}>下一页<ChevronRight/></button>}
        </>}
      </>}
      {menu==='models'&&<>
        <small>模型</small>
        {info.models.map(m=><button key={m.provider+'/'+m.model} disabled={busy} onClick={()=>{void call('select',m).then(reload).catch(report);setMenu('');setP({...p,level:''})}}>{m.model}{info.current.model===m.model&&m.provider===info.current.provider&&<Check/>}</button>)}
        {effortStatus&&<small>{effortStatus}</small>}
        {info.current.levels?.some(l=>l!=='off')&&<><hr/><small>思考强度</small>{info.current.levels.map(l=><button key={l} onClick={()=>setP({...p,level:l,levelModel:modelKey})}>{({off:'关闭',minimal:'最低',low:'低',medium:'中',high:'高',xhigh:'极高',max:'最高'} as Record<string,string>)[l]||l}{level===l&&<Check/>}</button>)}</>}
        <hr/><button onClick={openSettings}>管理模型<ChevronRight/></button>
      </>}
    </div></>}
    {settings&&<ModelSettings current={info.current} initialSection="model" theme={p.theme} onThemeChange={theme=>setP({...p,theme})} onClose={()=>setSettings(false)} onSaved={reload}/>}
  </div>
}
createRoot(document.getElementById('root')!).render(<Panel/>);
