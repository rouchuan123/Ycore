import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {Store} from '../src/store.js';
import {ModelConfiguration} from '../src/model-config.js';
import {Run} from '../src/runs.js';
import {executeWordTurn,loadSkills,type Turn} from '../src/word-turn.js';

type Step=[string,Record<string,unknown>]|string;
async function simulate(text:string,actions:Step[],control=true,followup?:string,approve=true,opts:{attachment?:string;track?:boolean;auto?:boolean;readOnly?:boolean}={}){
  const root=await mkdtemp(join(tmpdir(),'word-unit-'));
  const store=new Store(root);
  const models=new ModelConfiguration(store);
  const run=new Run('test1');
  const ops:string[]=[];
  const approvals:string[]=[];
  const decision:{indices?:number[];formatCopy?:boolean}={};
  run.subscribe(0,e=>{
    if(e.type==='approval.requested'){
      approvals.push(String(e.data.name));
      if(e.data.name==='word_apply_format'){
        assert.ok((e.data.arguments as any).offerCopy);
        assert.match((e.data.arguments as any).notice,/修订/);
        decision.formatCopy=text.includes('副本');
      }
      if(e.data.name==='word_verify_doi'||e.data.name==='word_apply_patch'||e.data.name==='word_convert_text_equations')decision.indices=[1];
      run.decide(e.data.id,approve);
    }
  });
  const seen:string[][]=[];
  const inputs:any[]=[];
  let reply='',i=0;
  const server=createServer(async(req,res)=>{
    if(req.method==='GET'){res.setHeader('content-type','application/json');res.end('{"data":[{"id":"test-model","contextWindow":48000,"maxTokens":4096}]}');return}
    let data='';for await(const chunk of req)data+=chunk;
    const request=JSON.parse(data);
    inputs.push(request.messages);
    seen.push((request.tools??[]).map((x:any)=>x.function.name));
    const step=actions[i++];
    if(Array.isArray(step)&&step[1].previewId==='from-preview'){
      const previews=request.messages.filter((m:any)=>m.role==='tool'&&m.content.includes('"previewId"'));
      step[1].previewId=JSON.parse(previews.at(-1).content).previewId;
    }
    if(!step){res.writeHead(400);res.end('unexpected call');return}
    res.writeHead(200,{'content-type':'text/event-stream'});
    function delta(payload:object,finish_reason:string|null=null){
      res.write('data: '+JSON.stringify({id:'reply-'+i,object:'chat.completion.chunk',created:1,model:'test-model',choices:[{index:0,delta:payload,finish_reason}]})+'\n\n');
    }
    delta({role:'assistant'});
    if(typeof step==='string'){delta({content:step});delta({},'stop')}
    else {delta({tool_calls:[{index:0,id:'id'+i,type:'function',function:{name:step[0],arguments:JSON.stringify(step[1])}}]});delta({},'tool_calls')}
    res.end('data: [DONE]\n\n');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  if(!address||typeof address==='string')throw Error('missing port');
  const timer=setTimeout(()=>run.stop(),25000);
  try{
    await mkdir(join(root,'sessions'));
    const settings={mode:'custom',provider:'test-word',model:'test-model',api:'openai-completions',baseUrl:'http://127.0.0.1:'+address.port+'/v1'} as const;
    await models.configure(settings,'fixture-only');
    await store.write('settings.json',settings);
    const turn:Turn={
      store,run,models,skills:await loadSkills(),templates:{list:()=>[],read(){},save(){}},decision,
      doi:async id=>{ops.push(id);return {doi:id,source:'test',status:'test'}} ,
      params:{attachment:opts.attachment?{name:'格式要求.md',text:opts.attachment}:undefined,preferences:{control,track:opts.track??true,access:(opts.auto??!text.includes('多段'))?'full':'ask',auto:opts.auto??!text.includes('多段')},text,selection:{readOnly:opts.readOnly,text:text.includes('多段')?'alpha\rbeta':'alpha',ref:'sel',start:0,end:5,length:6,paragraph:{ref:'para',text:'alpha\r',start:0,end:6}}},
      native:async(op,args)=>{
        ops.push(op);
        if(op==='subranges'){
          return {parts:(args as any).items.map((x:any)=>({text:x.text,ref:'sub-'+x.text}))};
        }
        if(op==='subrange'){
          const {text,occurrence,ref}=args as any;
          assert.equal(ref,'sel');
          assert.equal(occurrence,1);
          return {text,ref:'sub-'+text};
        }
        if(op==='validateTemplate')return {valid:true};
        if(op==='blocks'&&text==='补读长段')return {version:'snapshot',items:[{id:1,text:'al',truncated:true,start:0,end:6}],next:-1};
        if(op==='blocks')return {version:'snapshot',items:[{id:1,text:'alpha'},{id:2,text:'beta'}],next:-1};
        if(op==='extract'||op==='section'){
          assert.equal(op==='extract'?(args as any).assignment.version:(args as any).version,'snapshot');
          return {text:'alpha',ref:'chapter'};
        }
        if(op==='headingGaps')return {changes:[{before:'1 A',after:'1  A',change:{ref:'one'}}],skipped:0};
        if(op==='split')return {parts:[{ref:'one',text:'alpha'},{ref:'two',text:'beta'}],skipped:0,next:-1};
        if(op==='deliver')return {verified:true,kind:(args as any).kind};
        if(op==='format')return {verified:true,textUnchanged:true,track:(args as any).track};
        if(op==='objects')return (args as any).kind==='tables'?{snapshot:'table',total:1,list:[{i:1}]}:{snapshot:'table',total:0,list:[]};
        if(op==='textEquations')return {ticket:'fixture',items:[{label:'(2-1)',text:'x_t=y^2'},{label:'(2-2)',text:'a=b'}]};
        if(op==='convertTextEquations'){
          assert.deepEqual((args as any).indices,approvals.includes('word_convert_text_equations')?[1]:[0,1]);
          if(text.includes('未写入')&&ops.filter(s=>s===op).length===1)return {execution_status:'not_applied',retryable:true};
          if(text.includes('未知结果'))throw Error('Word connection lost');
          if(text.includes('预检失败'))return {execution_status:'not_applied',retryable:false};
          return {verified:true,converted:1};
        }
        if(op==='compose')return {verified:true};
        if(op==='patch')return {verified:true,received:(args as any).changes};
        if(op==='dois')return {items:[{value:'10.1234/first',paragraphStart:0},{value:'10.1234/second',paragraphStart:9}]};
        if(op==='structure')return {fingerprint:'one',paragraphs:[{start:0,end:6,kind:'paragraph'}]};
        if(op==='fingerprint')return {fingerprint:'one'};
        if(op==='read'&&(args as any).knownRef)return {reused:true,ref:'para',start:0,end:6,length:6};
        if(op==='read')return {text:'alpha\r',start:0,end:6,ref:'para'};
        if(op==='auditSelection')return {plan:'original',differences:{selection:1},canTrack:true};
        if(op==='audit'){
          assert.ok(!Object.hasOwn(args,'unverified'));
          return {plan:'a4',differences:{page:1,body:0,allText:1,heading3:0},unmatched:Object.hasOwn(args,'heading3')?['heading3']:[]};
        }
        if(op==='inspectUndo')return {token:'fixture-record',label:'文字编辑'};
        if(op==='undo'){assert.deepEqual((args as any).token,'fixture-record');return {verified:true}}
        if(op==='edit'){
          if(text.includes('全文'))assert.equal((args as any).reviewFingerprint,'one');
          return {verified:true};
        }
        throw Error(op);
      },
      step(){},delta:chunk=>{reply+=chunk}
    };
    await executeWordTurn(turn);
    if(followup){
      assert.ok(turn.sessionPath);
      await executeWordTurn({...turn,run:new Run('test1'),params:{...turn.params,text:followup}});
    }
    return {reply,seen,inputs,ops,approvals};
  }finally{
    clearTimeout(timer);server.close();server.closeAllConnections();await models.close();
    await rm(root,{recursive:true,force:true});
  }
}
test('page changes offer copies in ask mode and run directly with full access',{skip:process.platform!=='win32'},async()=>{
  const steps:Step[]=[['word_audit_format',{page:{top:30}}],['word_apply_format',{plan:'a4'}],'ok'];
  const copy=await simulate('排版副本',steps,true,undefined,true,{auto:false});
  assert.deepEqual(copy.ops,['audit','deliver']);
  assert.deepEqual(copy.approvals,['word_apply_format']);
  assert.match(JSON.stringify(copy.inputs.at(-1)),/originalUnchanged/);
  const direct=await simulate('排版页面',steps);
  assert.deepEqual(direct.ops,['audit','format']);
  assert.deepEqual(direct.approvals,[]);
});
test('full access permits structural edits even when tracking is unavailable',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('设置三线表',[['word_objects',{kind:'tables',start:1}],['word_compose',{action:'threeLineTable',index:1,snapshot:'table',outerPt:1.5,innerPt:.75}],'done']);
  assert.deepEqual(result.approvals,[]);
  assert.deepEqual(result.ops,['objects','compose']);
});
test('multi-paragraph selection can approve just one bounded paragraph and excludes unrelated ranges',{skip:process.platform!=='win32'},async()=>{
  const first={action:'replace',ref:'one',text:'A'}, second={action:'replace',ref:'two',text:'B'};
  const result=await simulate('润色多段选区',[['word_selection',{}],['word_paragraph',{}],
    ['word_apply_patch',{changes:[first,{...second,ref:'para'}]}],['word_apply_patch',{changes:[first,second]}],'ok']);
  assert.deepEqual(result.ops,['split','patch']);
  assert.deepEqual(result.approvals,['word_apply_patch']);
  const receipt=JSON.parse(result.inputs.at(-1).filter((m:any)=>m.role==='tool').at(-1).content);
  assert.deepEqual(receipt.received,[{...second,original:'beta'}]);
  assert.equal(receipt.skipped,1);
});
test('Crossref queries require a separate approval, respect individual choices and stop after refusal',{skip:process.platform!=='win32'},async()=>{
  const verify:Step=['word_verify_doi',{source:'document',offset:0}];
  const allowed=await simulate('核验 DOI',[verify,'ok']);
  assert.deepEqual(allowed.approvals,['word_verify_doi']);
  assert.deepEqual(allowed.ops,['dois','10.1234/second']);
  const rejected=await simulate('核验 DOI',[verify,verify,'ok'],true,undefined,false);
  assert.deepEqual(rejected.approvals,['word_verify_doi']);
  assert.deepEqual(rejected.ops,['dois']);
});
test('disabled document control retains conversational history without selection data',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('remember cobalt',['noted','cobalt'],false,'what color?');
  assert.match(JSON.stringify(result.inputs[1]),/remember cobalt/);
  assert.doesNotMatch(JSON.stringify(result.inputs),/alpha/);
  assert.deepEqual(result.ops,[]);
});
test('Word format schema accepts A4 millimetres and rejects invalid margins',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('检查页面格式',[['word_audit_format',{page:{width:210,height:297,top:30}}],['word_audit_format',{page:{top:151}}],'ok']);
  assert.deepEqual(result.ops,['audit']);
  assert.match(JSON.stringify(result.inputs[1]),/a4/);
});
test('undo uses full access for the latest owned group',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('撤销你刚才的修改',[['word_undo',{}],'ok']);
  assert.deepEqual(result.approvals,[]);
  assert.deepEqual(result.ops,['inspectUndo','undo']);
  const unrelated=await simulate('检查文档',['ok']);
  assert.ok(unrelated.seen[0].includes('word_undo'));
});
test('panel cannot use Word or built-in coding tools when document control is disabled',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('你好',['你好'],false);
  assert.deepEqual(result.seen,[[]]);
  assert.deepEqual(result.ops,[]);
  assert.doesNotMatch(JSON.stringify(result.inputs),/alpha/);
});
test('selection requests reject a paragraph ref even in automatic mode',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('润色选区',[['word_paragraph',{}],['word_edit',{ref:'para',action:'replace',text:'wrong'}],'retry']);
  assert.deepEqual(result.ops,[]);
  assert.ok(!result.seen[0].includes('word_apply_format'));
  assert.match(JSON.stringify(result.inputs.at(-1)),/本次只允许编辑发送时的选区/);
});
test('Word-native review records a complete read and validates the quote',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('全文逻辑检查',[['context_plan_review',{dimensions:['逻辑'],maxChars:300,breakBefore:[1]}],['word_read',{start:0,count:6}],['context_record_review',{block_id:'block_0',summary:'ok',findings:[{quote:'alpha',finding:'example'}]}],'ok']);
  assert.equal(result.reply,'ok');
  assert.deepEqual(result.ops,['structure','read','read','fingerprint','fingerprint']);
});
test('completed pre-edit review is separate from the edited document',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('全文逻辑检查并改写',[['context_plan_review',{dimensions:['逻辑'],maxChars:300,breakBefore:[1]}],['word_read',{start:0,count:6}],['context_record_review',{block_id:'block_0',summary:'reviewed',findings:[]}],['word_edit',{ref:'para',action:'replace',text:'fixed'}],'ok']);
  assert.equal(result.reply,'ok');
  assert.equal(result.ops.at(-1),'edit');
});
test('partial Word-native review cannot be reported as complete',{skip:process.platform!=='win32'},async()=>{
  await assert.rejects(simulate('总结全文',[['context_plan_review',{dimensions:['逻辑'],maxChars:300,breakBefore:[1]}],'done','done']),/不能作为全文结论/);
});

test('only explicitly tagged skills load without enabling document access',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('@学术写作 润色后译成英文，保留公式',['ok'],false);
  const prompt=JSON.stringify(result.inputs[0]);
  for(const name of ['学术写作']){
    assert.equal(prompt.split('name: '+name).length-1,1);
  }
  assert.ok(!prompt.includes('name: 论文排版')&&!prompt.includes('name: 公式处理'));
  assert.deepEqual(result.ops,[]);
  assert.deepEqual(result.seen,[[]]);
});

test('model discovers skills, corrects invalid names and resumes pending tasks',{skip:process.platform!=='win32'},async()=>{
  const r=await simulate('接着做',[['context_task_state',{pending:['阅读说明']}],['skill_load',{name:'../secret'}],'继续',
    ['skill_load',{name:'公式处理'}],['context_task_state',{pending:[]}],'完成']);
  assert.ok(r.seen[0].includes('word_verify_doi')&&r.seen[0].includes('context_plan_review'));
  assert.match(JSON.stringify(r.inputs.at(-1)),/name: 公式处理/);
  assert.deepEqual(r.ops,[]);
});

test('Word font schema, partial audit limits and qualified summary',{skip:process.platform!=='win32'},async()=>{
  const font={color:'#000000',italic:false,underline:'single',strike:'double',script:'sub',highlight:'yellow'};
  const checked=await simulate('主文档统一黑色，设置三级标题斜体，字符缩放 95%，按学校规范检查',
    [['word_blocks',{start:1}],['word_audit_format',{groups:[{role:'heading3',ids:[1]}],allText:font,heading3:{size:15},unverified:['学校徽标位置未核对']}],['word_apply_format',{plan:'a4'}],'剩余差异为 0，全部符合。']);
  assert.deepEqual(checked.ops,['blocks','audit','format']);
  assert.match(checked.reply,/字体颜色、斜体、下划线、删除线、上下标、突出显示/);
  assert.match(checked.reply,/三级标题未找到匹配段落/);
  assert.match(checked.reply,/学校徽标位置未核对/);
  assert.match(checked.reply,/字符缩放（排版工具暂不支持）/);
  assert.doesNotMatch(checked.reply,/剩余差异为 0|全部符合/);
  const skipped=await simulate('全文字体颜色统一黑色',[['word_blocks',{start:1}],['word_audit_format',{body:{size:12},groups:[{role:'body',ids:[1]}]}],'剩余差异为0']);
  assert.match(skipped.reply,/字体颜色未纳入核验/);
  const only=await simulate('检查着重号',[['word_audit_format',{unverified:['着重号']}],'ok']);
  assert.deepEqual(only.ops,[]);
  assert.match(only.reply,/未核验任何格式属性/);
});
test('selection character formatting is scoped, requires confirmation and rejects invalid colors',{skip:process.platform!=='win32'},async()=>{
  const act:Step=['word_format_selection',{font:{color:'#1122FF',script:'super'},apply:true}];
  const result=await simulate('选中文字改为蓝色上标',[act,'ok']);
  assert.deepEqual(result.ops,['auditSelection','format']);
  assert.deepEqual(result.approvals,[]);
  await assert.rejects(simulate('选区字体改色',[act,'ok'],true,undefined,false,{auto:false}),/用户拒绝/);
  const invalid=await simulate('排版检查',[['word_audit_format',{body:{color:'123',highlight:'orange'}}],'ok']);
  assert.deepEqual(invalid.ops,[]);
});

const readMath:Step=['word_selection',{}];
const mathBatch={targets:[{ref:'sel',original:'al',expression:'x_t=y^2'},{ref:'sel',original:'pha',expression:'a=b'}]};
const convertMath:Step=['word_convert_text_equations',mathBatch];
test('zero native equations block replacement before writing and allow a separately confirmed text conversion',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('把文中的公式文本转换成真正的公式',[
    ['word_objects',{kind:'equations',start:1}],
    ['word_compose',{action:'replaceEquation',snapshot:'table',index:1,original:'x_t=y^2',text:'x_t=y^2'}],
    readMath,convertMath,'ok'],true,undefined,true,{auto:false});
  assert.deepEqual(result.ops,['objects','subranges','textEquations','convertTextEquations']);
  assert.deepEqual(result.approvals,['word_convert_text_equations']);
  assert.match(JSON.stringify(result.inputs.at(-1)),/没有匹配的原生公式/);
  const restricted=await simulate('选区内公式转换',[['word_convert_text_equations',{}],'ok']);
  assert.deepEqual(restricted.ops,[]);
});

test('pre-write conflicts require fresh targets and new approval, unknown results block retry',{skip:process.platform!=='win32'},async()=>{
  const convert=convertMath;
  const retried=await simulate('公式转换，未写入',[readMath,convert,readMath,convert,'done'],true,undefined,true,{auto:false});
  assert.deepEqual(retried.ops,['subranges','textEquations','convertTextEquations','subranges','textEquations','convertTextEquations']);
  assert.deepEqual(retried.approvals,['word_convert_text_equations','word_convert_text_equations']);
  const invalid=await simulate('公式转换，预检失败',[readMath,convert,'done']);
  assert.deepEqual(invalid.ops,['subranges','textEquations','convertTextEquations']);
  await assert.rejects(simulate('公式转换，未知结果',[readMath,convert,convert,'stop']),/禁止继续写入/);
  await assert.rejects(simulate('公式转换',[readMath,convert,convert,'stop'],true,undefined,false,{auto:false}),/用户拒绝/);
});

test('Word applies attachment formula requests and heading spacing with the chosen approval mode',{skip:process.platform!=='win32'},async()=>{
  const steps:Step[]=[['word_blocks',{start:1}],['word_heading_spacing',{spaces:2,ids:[1],prefixes:['1']}],['word_objects',{kind:'equations',start:1}],readMath,convertMath,'done'];
  const options={attachment:'编号与标题文字之间空两格。\n公式也整理一下',track:false};
  const result=await simulate('按照这个要求修改',steps,true,undefined,true,options);
  assert.ok(result.seen[0].includes('word_convert_text_equations'));
  assert.deepEqual(result.ops,['blocks','headingGaps','patch','objects','subranges','textEquations','convertTextEquations']);
  assert.deepEqual(result.approvals,[]);
  const manual=await simulate('按照这个要求修改',steps,true,undefined,true,{...options,auto:false});
  assert.deepEqual(manual.approvals,['word_heading_spacing','word_convert_text_equations']);
  for(const text of ['总结这个附件','只检查，不要修改','按附件修改选区']){
    const limited=await simulate(text,['done'],true,undefined,true,options);
    assert.deepEqual(limited.ops,[]);
  }
});

test('full access discovers math without keywords and can convert multiple batches',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('继续完成刚才的工作',[
    readMath,['word_scan_math',mathBatch],convertMath,readMath,convertMath,'done']);
  assert.deepEqual(result.ops,['subranges','textEquations','convertTextEquations','subranges','textEquations','convertTextEquations']);
  assert.deepEqual(result.approvals,[]);
});

test('semantic tools refuse blind conversion, stale IDs and duplicate paragraph roles',{skip:process.platform!=='win32'},async()=>{
  const r=await simulate('设置正文并转换公式',[
    ['word_convert_text_equations',{scope:'all'}],
    ['word_audit_format',{body:{size:12}}],
    ['word_blocks',{start:1}],
    ['word_audit_format',{body:{size:12},groups:[{role:'body',ids:[3]}]}],
    ['word_audit_format',{body:{size:12},groups:[{role:'body',ids:[1,1]}]}],
    'done']);
  assert.deepEqual(r.ops,['blocks']);
  assert.deepEqual(r.approvals,[]);
});

test('read-only capture blocks writes before preview or approval',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('转换为原生公式',[readMath,convertMath,'done'],true,undefined,true,{readOnly:true,auto:false});
  assert.deepEqual(result.ops,[]);
  assert.deepEqual(result.approvals,[]);
  assert.match(JSON.stringify(result.inputs.at(-1)),/当前文档只读/);
});

test('semantic edits preserve parent scope and reject ambiguous substrings',{skip:process.platform!=='win32'},async()=>{
  const change={ref:'sel',original:'a',action:'replace',text:'A'};
  const r=await simulate('润色选中文字',[readMath,
    ['word_apply_patch',{changes:[change]}],
    ['word_apply_patch',{changes:[{...change,occurrence:1}]}],'done']);
  assert.deepEqual(r.ops,['subrange','patch']);
  assert.match(JSON.stringify(r.inputs.at(-1)),/原文重复/);
});

test('table writes must refer to the observed table or cell page',{skip:process.platform!=='win32'},async()=>{
  const r=await simulate('设置三线表',[
    ['word_objects',{kind:'tables',start:1}],
    ['word_compose',{action:'threeLineTable',index:2,snapshot:'table'}],
    ['word_compose',{action:'setCell',table:1,index:1,snapshot:'table',original:'a',text:'b'}],
    'done']);
  assert.deepEqual(r.ops,['objects']);
  assert.deepEqual(r.approvals,[]);
});

test('model may tighten approval but cannot remove it',{skip:process.platform!=='win32'},async()=>{
  const result=await simulate('让我过目后改',[['context_require_approval',{}],readMath,convertMath,'ok']);
  assert.deepEqual(result.approvals,['word_convert_text_equations']);
});

test('pending plans and repeated errors cannot loop indefinitely',{skip:process.platform!=='win32'},async()=>{
  await assert.rejects(simulate('分步处理',[['context_task_state',{pending:['核验']}],'done','done']),/计划未推进/);
  await assert.rejects(simulate('查看说明',Array.from({length:6},():Step=>['skill_load',{name:'missing'}])),/连续失败/);
});

test('chapter boundaries and template samples require read IDs',{skip:process.platform!=='win32'},async()=>{
  const sample:Step=['word_template',{action:'extract',groups:[{role:'body',ids:[1]}]}];
  const chapter:Step=['word_section',{first:1,last:2,start:0}];
  const result=await simulate('了解本节',[sample,chapter,['word_blocks',{start:1}],sample,chapter,'ok']);
  assert.deepEqual(result.ops,['blocks','extract','section']);
});

test('template saving validates only the supplied rules and always asks',{skip:process.platform!=='win32'},async()=>{
  const save:Step=['word_template',{action:'save',name:'示例',rules:{body:{size:12}}}];
  const result=await simulate('保存模板',[save,'ok']);
  assert.deepEqual(result.ops,['validateTemplate']);
  assert.deepEqual(result.approvals,['word_template']);
  await assert.rejects(simulate('保存模板',[save,save,'ok'],true,undefined,false),/用户拒绝/);
});
test('long paragraphs can be assigned only after a complete follow-up read',{skip:process.platform!=='win32'},async()=>{
  const sample:Step=['word_template',{action:'extract',groups:[{role:'body',ids:[1]}]}];
  const result=await simulate('补读长段',[['word_blocks',{start:1}],sample,['word_read',{start:0,count:6}],sample,'ok']);
  assert.deepEqual(result.ops,['blocks','read','extract']);
});

test('shared references, fresh reads, semantic preview and write invalidation',{skip:process.platform!=='win32'},async()=>{
  const read:Step=['word_read',{start:0,count:6}];
  const result=await simulate('按上下文处理',[read,read,['word_read',{start:0,count:6,fresh:true}],readMath,
    ['word_scan_math',mathBatch],['word_convert_text_equations',{previewId:'from-preview',review:{count:2,summary:'对照两项上下标'}}],read,'ok']);
  assert.deepEqual(result.ops,['read','read','read','subranges','textEquations','convertTextEquations','read']);
  const reads=result.inputs.at(-1).filter((x:any)=>x.role==='tool');
  assert.ok(!JSON.parse(reads.at(-1).content).reused);
  assert.match(JSON.stringify(result.inputs[2]),/reused/);
});
test('patch review is bound to the original batch and still requires approval',{skip:process.platform!=='win32'},async()=>{
  const changes=[{original:'al',action:'replace',text:'A'},{original:'pha',action:'replace',text:'B'}];
  const result=await simulate('核对术语',[readMath,['word_apply_patch',{parentRef:'sel',changes,previewOnly:true}],
    ['word_apply_patch',{previewId:'from-preview',review:{count:1,summary:'数量错误'}}],
    ['word_apply_patch',{previewId:'from-preview',review:{count:2,summary:'术语一致'}}],
    ['word_apply_patch',{previewId:'from-preview',review:{count:2,summary:'不能重用'}}],'ok'],true,undefined,true,{auto:false});
  assert.deepEqual(result.ops,['subranges','patch']);
  assert.deepEqual(result.approvals,['word_apply_patch']);
});
test('skill discovery supports multiple allowed names and no automatic keyword match',{skip:process.platform!=='win32'},async()=>{
  const r=await simulate('改公式和段落',[['skill_load',{names:['公式处理','论文排版']}],'ok']);
  assert.doesNotMatch(JSON.stringify(r.inputs[0]),/name: 公式处理/);
  assert.match(JSON.stringify(r.inputs[1]),/name: 公式处理/);
  assert.match(JSON.stringify(r.inputs[1]),/name: 论文排版/);
});

test('shared parent must be readable, unambiguous and consistent',{skip:process.platform!=='win32'},async()=>{
  const scan=(target:object):Step=>['word_scan_math',{parentRef:'sel',targets:[target]}];
  const result=await simulate('处理选中部分',[readMath,scan({}),scan({original:'a'}),scan({original:'al',ref:'para'}),
    ['word_scan_math',{parentRef:'sel',targets:[{original:'al'},{original:'pha'}]}],'ok']);
  assert.deepEqual(result.ops,['subranges','textEquations']);
});
