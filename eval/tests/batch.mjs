// Offline regression. Only used by word.mjs --batch with its synthetic loopback model.
import { randomBytes, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Run } from '../../apps/agent-server/dist/runs.js'
import { Store } from '../../apps/agent-server/dist/store.js'
import { executeWordTurn, loadSkills } from '../../apps/agent-server/dist/word-turn.js'
import { fixture } from '../../apps/eval-server/runner.mjs'

const pairs = [
  ['phi', '\\phi'], ['eps_theta','\\epsilon_\\theta'], ['z0_hat','\\hat{z}_0'],
  ['z ~ N(0,I)','z\\sim\\mathcal{N}(0,I)'], ['Theta_hat','\\hat{\\Theta}'],
  ['sigma(v_i) <= 0.5','\\sigma(v_i)\\le 0.5'], ['x_T','x_T'],
  ['p_i=b-a','p_i=b-a'], ['e=d^2','e=d^2'], ['s_c','s_c'],
  ['q=sqrt(1-alpha_bar_t)','q=\\sqrt{1-\\bar{\\alpha}_t}'], ['x0_hat','\\hat{x}_0'],
]
const text = ['Input', 'Output'].map(label=>label+' '+pairs.map(([s])=>s).join(', ')+'.').join(' ')
export function plan(n,last) {
  if(n===0)return ['skill_load',{name:'公式处理'}]
  if(n===1)return ['word_read',{start:0,count:20000}]
  if(n===2)return ['word_scan_math',{parentRef:last.ref,targets:[1,2].flatMap(occurrence=>
    pairs.map(([original,expression])=>({original,expression,occurrence}))) }]
  if(n===3)return ['word_convert_text_equations',{previewId:last.previewId,
    review:{count:24,summary:'两组对应相同变量，核对下标、平方、差值和根号范围。'}}]
  return '已核对。'
}

export async function verify(host,models,config,root) {
  const path=join(root,'after.docx')
  copyFileSync(fixture('D01'),path)
  const request=(op,args)=>host.request(op,args)
  const run=new Run(randomUUID())
  const store=new Store(root)
  const settings=await models.select(config.provider,config.model)
  store.settings=async()=>settings
  mkdirSync(join(root,'sessions'),{recursive:true})
  const native=[],tools=[]
  const timer=setTimeout(()=>run.stop(),90000)
  try {
    const entry=await request('open',{path,fixture:'D01',paragraph:1,offset:0,text:'',visible:false})
    const row=(await request('blocks',{start:1})).items[1]
    const target=await request('find',{start:row.start,text:row.text.slice(0,200)})
    assert.ok((await request('edit',{requestId:randomBytes(32).toString('hex'),track:false,
      action:'replace',ref:target.ref,original:target.text,text})).verified)
    await executeWordTurn({
      run,store,models,decision:{},skills:await loadSkills(),
      templates:{list:()=>[]},step(){},delta(){},
      params:{text:'复核两组变量并转为原生公式',selection:entry.selection,
        preferences:{control:true,track:false,access:'full'}},
      observe({kind,name}){if(kind==='call')tools.push(name)},
      native(op,args){native.push(op);return request(op,args)},
    })
    assert.deepEqual(tools,['skill_load','word_read','word_scan_math','word_convert_text_equations'])
    assert.deepEqual(native,['read','subranges','textEquations','convertTextEquations'])
    const after=await request('finish',{fixture:'D01'})
    assert.equal(after.math.length,24)
    assert.ok(after.paras[1].text.includes('Input ')&&after.paras[1].text.includes('Output '))
    console.log('24 math objects, 4 model tool calls, 1 batch, 0 word_range calls')
  } finally {
    clearTimeout(timer)
    await request('close',{})
  }
}
