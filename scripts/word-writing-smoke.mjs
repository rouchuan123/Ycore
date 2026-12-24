// Explicit live evaluation on synthetic prose. No document files or saved chats are used.
import {ModelConfiguration} from '../apps/agent-server/dist/model-config.js';
import {Run} from '../apps/agent-server/dist/runs.js';
import {Store} from '../apps/agent-server/dist/store.js';
import {executeWordTurn,loadSkills} from '../apps/agent-server/dist/word-turn.js';
import {mkdtemp,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

if(!process.argv.includes('--live'))throw Error('Use --live for synthetic model checks');
const installed=process.env.YCORE_LIVE_CONFIG;
if(!installed)throw Error('Set YCORE_LIVE_CONFIG to the Word configuration directory');
const config=new Store(resolve(installed));
const models=new ModelConfiguration(config);
const store=new Store(await mkdtemp(resolve('tmp/word-writing-')));
const skills=await loadSkills();
await mkdir(join(store.root,'sessions'));
await store.write('settings.json',await config.settings());
const prose='本研究在 25 °C 下进行了 32 次测量[7]。结果表明，误差可能降低 12%。';
async function check(text,body,validate){
  let reply='';
  const run=new Run('fixture-'+Date.now());
  const timer=setTimeout(()=>run.stop(),120000);
  const steps=[];
  const ranges=[];
  const turn={store,run,models,skills,decision:{},templates:{list:()=>[]},
    params:{preferences:{control:true,auto:false,track:true},text,selection:{text:body,ref:'test',start:0,end:body.length,length:body.length}},
    native:async(op,args)=>{
      if(op==='structure')return {fingerprint:'test-v1',paragraphs:[{start:0,end:body.length,kind:'body'}]};
      if(op==='fingerprint')return {fingerprint:'test-v1'};
      if(op==='read'){
        const start=args.start,end=Math.min(start+args.count,body.length);
        ranges.push([start,end]);
        return {ref:'r'+start,text:body.slice(start,end),start,end,length:body.length};
      }
      throw Error('Only synthetic read operations are available.');
    },step:t=>steps.push(t),delta:t=>{reply+=t}};
  run.subscribe(0,e=>{if(e.type==='approval.requested')run.decide(e.data.id,false)});
  try{
    await executeWordTurn(turn);
    validate(reply,steps,ranges);
    console.log('PASS',text.slice(0,15),steps.length,'steps',ranges.length,'reads');
  }finally{clearTimeout(timer)}
}
try{
  await check('将选区翻译成英文，保留所有数值、单位、引文和不确定语气。只在聊天中给出译文。',prose,(s,steps)=>{
    for(const v of ['25','32','[7]','12'])assert.ok(s.includes(v));
    assert.match(s,/may|might|could|potential|possible/i);
    assert.ok(steps.some(t=>t.includes('翻译')));
  });
  await check('学术润色选中文字，缩写至一句话，保留温度、测量次数、百分数和引用编号。只在聊天中给出建议。',prose,s=>{
    for(const v of ['25','32','[7]','12'])assert.ok(s.includes(v));
    assert.ok(/可能|或可|有望|或能/.test(s));
  });
  const long='实验组使用 32 个样本。'+'数据经过匿名化处理，记录每次实验的温度与湿度。'.repeat(265)+'本研究没有新增样本。结论中实验组使用 47 个样本。';
  assert.ok(long.length>6000);
  await check('全文逻辑检查，逐块核对实验组样本数是否一致。只报告冲突和原文证据，不要编辑。',long,(s,steps,ranges)=>{
    assert.ok(s.includes('32')&&s.includes('47'));
    assert.ok(ranges.some(([a,b])=>a===0&&b>=6000)&&ranges.some(([,b])=>b===long.length));
  });
}finally{await models.close()}
