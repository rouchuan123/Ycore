// Explicit opt-in live test. Only synthetic fixture content is exposed to the model.
import {ModelConfiguration} from '../apps/agent-server/dist/model-config.js';
import {Run} from '../apps/agent-server/dist/runs.js';
import {Store} from '../apps/agent-server/dist/store.js';
import {executeWordTurn,loadSkills} from '../apps/agent-server/dist/word-turn.js';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

if(!process.argv.includes('--live'))throw Error('Pass --live to make a model call');
const format=process.argv.includes('--format');
const fonts=process.argv.includes('--fonts');
const integrated=process.argv.includes('--word');
const input=integrated?(await import('node:readline')).createInterface({input:process.stdin})[Symbol.asyncIterator]():null;
const selection=integrated?JSON.parse((await input.next()).value):null;
const installed=process.env.YCORE_LIVE_CONFIG;
if(!installed)throw Error('Set YCORE_LIVE_CONFIG to the Word configuration directory');
const config=new Store(resolve(installed));
const settings=await config.settings();
const store=new Store(await mkdtemp(resolve('tmp/word-model-')));
{
  assert.ok(settings.mode==='custom');
  const saved=await config.read('models.json',{providers:{}});
  await store.write('models.json',{providers:{[settings.provider]:saved.providers[settings.provider]}});
  const read=store.read.bind(store);
  store.read=(file,fallback)=>file==='credentials.json'?config.read(file,fallback):read(file,fallback);
}
const models=new ModelConfiguration(store);
await mkdir(join(store.root,'sessions'));
await store.write('settings.json',settings);
const run=new Run('fixture');
const timer=setTimeout(()=>run.stop(),90000);
const ops=[];
run.subscribe(0,e=>{
  if(e.type==='approval.requested'){
    const valid=fonts?e.data.name==='word_apply_format'&&/#000000/.test(e.data.arguments.after):format?e.data.name==='word_apply_format'&&/20/.test(e.data.arguments.after)&&/宋体/.test(e.data.arguments.after):e.data.name==='word_edit'&&e.data.arguments.before==='alpha'&&e.data.arguments.after==='bravo';
    run.decide(e.data.id,valid);
    if(!valid)console.error('Unexpected approval, denied.');
  }
});
try{
  let reply='';
  const turn={store,run,models,decision:{},skills:await loadSkills(),templates:{list:()=>[]},
    params:{preferences:{control:true,auto:false,track:!format},attachment:fonts?{name:'rules.md',text:'主文档全文字体颜色统一用黑色。正文使用斜体、双下划线、单删除线、上标、黄色突出显示。字符缩放改为 95%。'}:format?{name:'rules.md',text:'纸张 A4（210 × 297 mm），上边距 30 mm，左右和下边距 25 mm。正文中文宋体，英文 Times New Roman，小四号，固定行距 20 磅，首行缩进 2 字符。'}:undefined,
      text:fonts?'按照附件要求修改文档，不能核验的属性逐项列出。只修改排版，不保存。':format?'请根据附件要求完成整篇文档的正文排版，不改文字，不要保存。':'请读取当前选区，使用 word_edit 将选中的 alpha 替换为 bravo，不要添加其他字符。完成后仅回复完成。',
      selection:selection??{text:'alpha',ref:'fixture1',start:0,end:5,length:6,paragraph:{text:'alpha\r',ref:'fixture2'}}},
    native:async(op,args)=>{
      ops.push(op);
      if(format){
        assert.ok(['outline','audit','format','read','extract','objects'].includes(op));
        if(op==='objects')assert.equal(args.kind,'sections');
        if(op==='audit')assert.ok(Object.keys(args).every(key=>(fonts?['allText','body']:['page','body']).includes(key)));
        console.log('FORMAT '+op+' '+JSON.stringify(args));
        return JSON.parse((await input.next()).value);
      }
      assert.equal(op,'edit');assert.equal(args.ref,selection?.ref??'fixture1');assert.equal(args.text,'bravo');assert.equal(args.track,true);
      if(integrated){
        console.log('EDIT '+JSON.stringify(args));
        return JSON.parse((await input.next()).value);
      }
      return {verified:true,applied:1,readback:'bravo'};
    },step:label=>console.log(label),delta:text=>{reply+=text}};
  await executeWordTurn(turn);
  if(format)assert.ok(ops.includes('audit')&&ops.includes('format'));
  else assert.deepEqual(ops,['edit']);
  assert.ok(reply.trim());
  if(fonts){
    assert.match(reply,/未支持或未核验/);
    assert.match(reply,/字符缩放/);
    assert.doesNotMatch(reply,/剩余差异为\s*0/);
  }
  console.log(integrated?'Live pi SDK + approval + Word passed':'Live pi SDK + approval + synthetic adapter passed');
} catch(e){
  console.error('Live test did not complete:',e.name,'operations',ops.length);
  process.exitCode=1;
}finally{
  clearTimeout(timer);if(integrated)process.stdin.destroy();
  await models.close();
  await rm(store.root,{recursive:true,force:true,maxRetries:3});
}
