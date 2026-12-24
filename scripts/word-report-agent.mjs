// Explicit live fixture. Only use with an authorized report copy and model.
import {ModelConfiguration} from '../apps/agent-server/dist/model-config.js';
import {Run} from '../apps/agent-server/dist/runs.js';
import {Store} from '../apps/agent-server/dist/store.js';
import {executeWordTurn,loadSkills} from '../apps/agent-server/dist/word-turn.js';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';

if(!process.argv.includes('--live'))throw Error('Pass --live to make a model call');
const input=(await import('node:readline')).createInterface({input:process.stdin})[Symbol.asyncIterator]();
const {selection,attachment}=JSON.parse((await input.next()).value);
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
const timer=setTimeout(()=>run.stop(),600000);
run.subscribe(0,e=>{if(e.type==='approval.requested'){console.error('Unexpected approval',e.data.name);run.decide(e.data.id,false)}});
try{
  await executeWordTurn({store,run,models,decision:{},skills:await loadSkills(),templates:{list:()=>[]},
    params:{preferences:{control:true,access:'full',auto:true,track:false},attachment,selection,text:'按照格式要求进行修改'},
    native:async(op,args)=>{
      console.log(JSON.stringify({op,args}));
      const data=JSON.parse((await input.next()).value);
      if(data.error)throw Error(data.error);
      return data;
    },step(){},delta(){}});
}catch(error){console.error('Live run failed',error.name, /模型请求失败/.test(error.message)?'model request failed':'turn error');process.exitCode=1}
finally{
  clearTimeout(timer);process.stdin.destroy();
  await models.close();
  await rm(store.root,{recursive:true,force:true,maxRetries:3});
}
