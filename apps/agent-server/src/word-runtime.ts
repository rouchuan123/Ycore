import {connect} from 'node:net';
import {createInterface} from 'node:readline';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join,basename} from 'node:path';
import {mkdir,rm} from 'node:fs/promises';

import {ModelConfiguration} from './model-config.js';
import {Run} from './runs.js';
import {Store} from './store.js';
import {ModelService} from './model-service.js';
import {ContextStore} from './context-store.js';
import {executeWordTurn,loadSkills, type Turn} from './word-turn.js';

const name=process.argv[2];
if(name==='--check-install'){
  const db=new DatabaseSync(':memory:');
  db.exec('SELECT 1');
  db.close();
  const available=await loadSkills();
  process.exit(available.some(s=>s.name==='公式处理')?0:1);
}
if(!/^ycore-[a-f0-9]{32}$/.test(name)) throw Error('Invalid pipe');
const socket=connect('\\\\.\\pipe\\'+name);
socket.on('close',()=>process.exit(0));
socket.on('error',()=>process.exit(1));
const root=process.env.YCORE_SMOKE==='1'&&process.env.YCORE_TEST_DATA||join(process.env.YCORE_WORD_HOME||join(process.env.LOCALAPPDATA!,'YCore'),'Word');
// Older releases stored absolute paths. Resolve only session filenames in this installation.
function sessionFile(path:unknown){
  if(typeof path!=='string'||!path)return undefined;
  const file=basename(path);
  if(!/^[a-z0-9_.-]+\.jsonl$/i.test(file))throw Error('会话路径无效');
  return join(root,'sessions',file);
}
const store=new Store(root);
await mkdir(join(root,'sessions'),{recursive:true});
const models=new ModelConfiguration(store);
await store.init();
await new ContextStore(store.root).recover();
const service=new ModelService(store,models);
const skills=await loadSkills();
const db=new DatabaseSync(join(root,'word.sqlite'));
db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, doc TEXT, title TEXT, lines TEXT, path TEXT, updated INTEGER)');
db.exec('CREATE TABLE IF NOT EXISTS private_chats(id TEXT PRIMARY KEY,path TEXT NOT NULL)');
db.exec('CREATE TABLE IF NOT EXISTS deleted_chats(id TEXT PRIMARY KEY)');
const tasks=new Map<string,{id:string;run:Run;session:string;decision:{indices?:number[];formatCopy?:boolean}}>();
db.exec('CREATE TABLE IF NOT EXISTS templates(name TEXT PRIMARY KEY,rules TEXT NOT NULL)');
const templates={
  list:()=>db.prepare('SELECT name FROM templates ORDER BY name').all().map(r=>String(r.name)),
  read:(name:string)=>{
    const row=db.prepare('SELECT rules FROM templates WHERE name=?').get(name);
    if(!row)throw Error('模板不存在');
    return JSON.parse(String(row.rules));
  },
  save:(name:string,rules:object)=>{db.prepare('INSERT OR REPLACE INTO templates VALUES(?,?)').run(name,JSON.stringify(rules))}
};
const calls=new Map<string,{panel:string;reply:(m:any)=>void}>();
function post(panel:string,data:object){socket.write(JSON.stringify({panel,...data})+'\n')}
function native(panel:string,run:string,operation:string,args:object){
  const toolId=randomUUID();
  return new Promise<any>((resolve,reject)=>{
    const timer=setTimeout(()=>{calls.delete(toolId);reject(Error('Word 未响应，执行结果未知，请检查后再继续'))},120000);
    calls.set(toolId,{panel,reply:m=>{clearTimeout(timer);calls.delete(toolId);if(m.error)reject(Error(m.error));else resolve(m.result)}});
    post(panel,{toolId,operation,args,run});
  });
}
async function info(document:string){
  const current=await store.settings();
  const catalog=await models.catalog();
  const entries=[catalog.chatgpt,...catalog.connections].filter(p=>p.configured).flatMap(p=>p.models.map(m=>({provider:p.id,model:m.id})));
  const {levels,defaultLevel}=await models.wordModel(current);
  const rows=db.prepare('SELECT id,title,updated FROM chats WHERE doc=? ORDER BY updated DESC LIMIT 40').all(document);
  return {current:{...current,levels,defaultLevel},models:entries,skills:skills.map(s=>s.name),
    sessions:rows};
}
async function handle(m:any){
  const {panel,method,id,document,parameters:p}=m;
  if(m.toolId){const call=calls.get(m.toolId);if(call&&call.panel===panel)call.reply(m);return}
  const task=tasks.get(panel);
  const reply=(data:unknown)=>post(panel,{id,data});
  // The native host supplies the original unsaved window ID outside UI parameters.
  // Only its first saved path inherits transient chats. Save As keeps separate histories.
  if(!task && document && document===m.firstSaved && /^[a-f0-9]{32}$/.test(m.temporary??'') &&
      /^[A-Za-z0-9+/]{43}=$/.test(document)){
    db.prepare('UPDATE chats SET doc=? WHERE doc=?').run(document,m.temporary);
  }
  switch(method){
    case 'init':return reply(await info(document));
    case 'efforts':{
      const settings=await store.settings();
      const {levels,defaultLevel}=await models.wordModel(settings,true);
      return reply({provider:settings.provider,model:settings.model,levels,defaultLevel});
    }
    case 'deleteHistory':{
      if(!document||typeof p.id!=='string'||!(/^[a-f0-9-]{36}$/.test(p.id)))throw Error('无效会话');
      if([...tasks.values()].some(t=>t.session===p.id))throw Error('会话仍在运行，请先停止任务');
      const files=new Set<string>();
      db.exec('BEGIN IMMEDIATE');
      try{
        const row=db.prepare('SELECT c.path, p.path AS privatePath FROM chats c LEFT JOIN private_chats p ON c.id=p.id WHERE c.doc=? AND c.id=?').get(document,p.id);
        if(!row)throw Error('未找到此文档的会话');
        for(const path of [row.path,row.privatePath]){
          const file=sessionFile(path);if(file)files.add(file);
        }
        db.prepare('DELETE FROM private_chats WHERE id=?').run(p.id);
        db.prepare('DELETE FROM chats WHERE doc=? AND id=?').run(document,p.id);
        db.prepare('INSERT OR IGNORE INTO deleted_chats VALUES(?)').run(p.id);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
      const removed=await Promise.allSettled([...Array.from(files,f=>rm(f,{force:true})),rm(join(root,'context',p.id),{force:true,recursive:true})]);
      return reply({partial:removed.some(r=>r.status==='rejected')});
    }
    case 'history':{
      const row=db.prepare('SELECT lines FROM chats WHERE doc=? AND id=?').get(document,p.id);
      if(!row)throw Error('未找到此文档的会话');
      return reply(JSON.parse(String(row.lines)));
    }
    case 'detach':
      task?.run.stop();
      for(const c of calls.values())if(c.panel===panel)c.reply({error:'窗格已关闭，请复核文档状态'});
      return;
    case 'decide':
      if(!task?.run.decide(p.id,p.approved===true))throw Error('确认请求已过期');
      task.decision.formatCopy=p.formatCopy===true;
      task.decision.indices=Array.isArray(p.indices)?p.indices:undefined;
      return reply({});
    case 'stop':if(task&&task.id===p.run)task.run.stop();return reply({});
    case 'select':
      return reply(await service.execute('select',{provider:p.provider,model:p.model},tasks.size>0));
    case 'model':
      return reply(await service.execute(p.action,p.body,tasks.size>0));
    case 'send':{
      if(task||[...tasks.values()].some(t=>t.session===p.session)||service.busy)throw Error('当前会话或配置正忙');
      if(!/^[\da-f-]{36}$/.test(p.session)||typeof p.text!=='string'||!p.text.trim())throw Error('消息无效');
      const prior=db.prepare('SELECT * FROM chats WHERE id=?').get(p.session);
      if(prior&&prior.doc!==document)throw Error('文档路径已变化，请新建聊天。原会话保留在原文档中。');
      const run=new Run(p.session);
      const decision={};
      
      const lines=prior?JSON.parse(String(prior.lines)):[];
      const message={error:undefined as string|undefined,role:'assistant',content:'',steps:[] as string[],seconds:0};
      const emit=(type:string,data:object)=>post(panel,{event:'run',run:p.run,data:{run:p.run,type,...data}});
      run.subscribe(0,e=>{
        if(e.type==='approval.requested')emit('approve',{approval:{id:e.data.id,...e.data.arguments as object}});
      });
      const turn:Turn={run,models,store,skills,templates,params:p,decision,sessionPath:sessionFile(p.preferences.control?prior?.path:db.prepare('SELECT path FROM private_chats WHERE id=?').get(p.session)?.path),
        native:(op,args)=>native(panel,p.run,op,args),
        step:text=>{if(text!==message.steps.at(-1)){message.steps.push(text);emit('step',{text})}},
        delta:text=>{message.content+=text;emit('delta',{text})}};
      // Persist an interruption marker before the first tool can run. Never
      // replay an in-flight operation or reuse a half-written model session.
      const checkpoint=[...lines,{role:'user',content:p.text},{role:'assistant',content:'',
        error:'本轮没有完成记录，可能仍在执行或连接已中断。请核对 Word，不会自动重试。'}];
      db.exec('BEGIN IMMEDIATE');
      try{
        if(db.prepare('SELECT 1 FROM deleted_chats WHERE id=?').get(p.session))throw Error('这条会话已被删除，请新建聊天');
        const saved=db.prepare('INSERT INTO chats VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET lines=excluded.lines,path=excluded.path,updated=excluded.updated WHERE chats.doc=excluded.doc AND chats.updated=?')
          .run(p.session,document,p.title,JSON.stringify(checkpoint),p.preferences.control?null:prior?.path??null,Date.now(),prior?.updated??null);
        if(!saved.changes)throw Error('会话已发生变化，请重新打开历史');
        if(!p.preferences.control)db.prepare('DELETE FROM private_chats WHERE id=?').run(p.session);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
      tasks.set(panel,{id:p.run,run,session:p.session,decision});
      reply({started:true});
      let error:string|undefined;
      try{await executeWordTurn(turn)}
      catch(e){error=run.controller.signal.aborted?'已停止后续操作。已执行的修改请在 Word 中检查。':e instanceof Error?e.message:'本轮未完成'}
      finally{
        message.seconds=Math.round((Date.now()-run.startedAt)/1000);
        message.error=error;
        lines.push({role:'user',content:p.text},message);
        try{
          db.exec('BEGIN IMMEDIATE');
          if(!p.preferences.control&&turn.sessionPath)db.prepare('INSERT OR REPLACE INTO private_chats VALUES(?,?)').run(p.session,basename(turn.sessionPath));
          const saved=db.prepare('UPDATE chats SET lines=?,path=?,updated=? WHERE id=? AND doc=? AND lines=?')
            .run(JSON.stringify(lines),(p.preferences.control?(turn.sessionPath?basename(turn.sessionPath):null):prior?.path)??null,Date.now(),p.session,document,JSON.stringify(checkpoint));
          if(!saved.changes)throw Error('会话已变化');
          db.exec('COMMIT');
        }catch{if(db.isTransaction)db.exec('ROLLBACK');error='无法保存历史，请核对 Word 中的修改'}
        tasks.delete(panel);
        emit('end',{seconds:message.seconds,error});
      }
      return;
    }
    default:throw Error('不支持的请求');
  }
}
createInterface({input:socket}).on('line',line=>{
  const m=JSON.parse(line);
  void handle(m).catch(e=>post(m.panel,{id:m.id,run:m.parameters?.run,error:e instanceof Error?e.message:'请求失败'}));
});
