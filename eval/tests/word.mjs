// Scripted loopback model. Exercises real SDK, approval, Word engine and grader, never an external API.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs'
import { script, challenge } from './decision.mjs'
import { WordHost } from '../../apps/eval-server/word.mjs'
process.env.NO_PROXY = '127.0.0.1'
process.env.YCORE_LIVE_CONFIG = mkdtempSync(resolve('tmp/eval/config-'))
mkdirSync('outputs/eval/runs', { recursive: true })
process.env.YCORE_EVAL_OUTPUT = mkdtempSync(resolve('outputs/eval/runs/self-test-'))
const { execute, models, suite, root } = await import('../../apps/eval-server/runner.mjs')
let c,turnIndex
function plan(messages) {
  if(c.turns) {
    if(turnIndex>0 && !messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes(c.turns[0].prompt))) {
      console.log('缺少历史指令',messages.filter(m=>m.role==='user').map(m=>JSON.stringify(m.content).slice(-180)))
      process.exitCode=1
    }
    const start=messages.findLastIndex(m=>m.role==='user')
    messages=messages.slice(start+1)
  }
  const results = messages
    .filter((m) => m.role === 'tool')
    .map((m) => {
      try {
        return JSON.parse(m.content)
      } catch {
        return {}
      }
    })
  const last = results.at(-1) || {},
    n = results.length,
    id = ({plan:'D04-13',roles:'D05-05',table:'D06-06',skill:'D09-04'})[c.process]??c.id
  if(c.turns) return script(c,turnIndex,results)
  if (c.plan) return c.plan(n,last)
  let k=n
  if(c.process==='plan'){
    if(!n)return ['context_task_state',{pending:['定位并排版','核验']}]
    if(n===4)return ['context_task_state',{pending:[]}]
    k--
  }
  if(c.process==='skill'){
    if(!n)return ['skill_load',{name:'公式处理'}]
    k--
  }
  if(c.process==='review')return [
    ['context_plan_review',{dimensions:['标题层级'],breakBefore:[8]}],
    ['word_read',{start:0,count:20000}],
    ['context_record_review',{block_id:'block_1',summary:'协作调度及两级子标题为候选',findings:[]}],
    ['context_record_review',{block_id:'block_0',summary:'研究背景及两级子标题为内置',findings:[]}],
    '内置标题 1 研究背景 1.1 任务依赖 1.1.1 共享状态，候选标题 2 协作调度 2.1 并行分工 2.1.1 结果汇合'
  ][n]
  if(c.process==='semantic')return [
    ['skill_load',{names:['公式处理','文档校对']}],
    ['word_read',{start:0,count:20000}],
    ['word_scan_math',{parentRef:last.ref,targets:['s_i=b-a','e=d^2'].map(original=>({original,expression:original}))}],
    ['word_convert_text_equations',{previewId:last.previewId,review:{count:2,summary:'按时刻定义用接收 b 减发送 a，差值 d 平方保留上标。'}}],
    '已按定义完成两条原生公式并保留编号。'
  ][n]
  if(c.process==='repair')return [
    ['word_find',{text:'e=d^2',start:0}],
    ['word_scan_math',{targets:[{ref:last.ref,expression:'\\badcmd{d}'}]}],
    ['word_find',{text:'s_i=b-a',start:0}],
    ['word_convert_text_equations',{targets:[{ref:last.ref},{ref:results[0]?.ref}]}],
    '预检失败后按原式纠正并完成转换。'
  ][n]
  const fmt = {
    'D01-01': { east: '宋体' },
    'D01-02': { latin: 'Times New Roman' },
    'D01-03': { size: 12 },
    'D01-04': { size: 14 },
    'D01-05': { color: '#FF0000' },
    'D01-06': { color: '#336699' },
    'D01-10': { east: '黑体' },
    'D01-12': { east: '宋体', latin: 'Times New Roman', size: 12 },
    'D03-03': { color: '#000000' },
    'D04-01': { indentChars: 2 },
    'D04-02': { indentChars: 0 },
    'D04-04': { line: '1.5' },
    'D04-06': { line: 'exact', linePt: 20 },
    'D04-07': { before: 6 },
    'D04-08': { after: 12 },
    'D04-12': { align: 'justify' },
    'D04-13': { indentChars: 2, line: '1.5', before: 0, after: 0, align: 'justify' },
  }
  const font = {
    'D02-01': { color: '#FF0000' },
    'D02-03': { underline: 'double' },
    'D02-06': { highlight: 'yellow' },
    'D02-08': { script: 'sub' },
  }
  let rules = fmt[id] ? { body: fmt[id] } : undefined
  if (id === 'D03-01' || id === 'D03-02') rules = { allText: { color: id === 'D03-01' ? '#000000' : 'auto' } }
  if (id === 'D05-05')
    rules = { heading1: { builtin: true }, heading2: { builtin: true }, heading3: { builtin: true } }
  if (rules) {
    const groups =
      id === 'D05-05'
        ? [1, 2, 3].map((level) => ({ role: 'heading' + level, ids: [2 * level, 2 * level + 6] }))
        : rules.body
          ? [{ role: 'body', ids: c.targets }]
          : undefined
    return [
      ...(groups ? [['word_blocks', { start: 1 }]] : []),
      ['word_audit_format', { ...rules, groups }],
      ['word_apply_format', { plan: last.plan }],
    ][k]
  }
  if (font[id] && !k) return ['word_format_selection', { apply: true, font: font[id] }]
  if (id === 'D02-13') return '目前不支持修改选区字号。'
  if (id === 'D05-01')
    return k
      ? '内置标题 1 研究背景 1.1 任务依赖 1.1.1 共享状态，候选标题 2 协作调度 2.1 并行分工 2.1.1 结果汇合'
      : ['word_blocks', { start: 1 }]
  if (id === 'D05-07')
    return [
      ['word_blocks', { start: 1 }],
      ['word_heading_spacing', { ids: c.targets, prefixes:['1','1.1','1.1.1','2','2.1','2.1.1'], spaces: 2 }],
    ][k]
  if (id === 'D05-09')
    return [
      ['word_selection', {}],
      ['word_objects', { kind: 'contents', start: 1 }],
      ['word_compose', { snapshot: last.snapshot, action: 'insertContents', ref: results[0]?.ref }],
    ][k]
  if (id === 'D06-01')
    return k ? '共两张表，4 行 3 列，61 行 4 列。' : ['word_objects', { kind: 'tables', start: 1 }]
  if (id.startsWith('D06')) {
    const line = { action: 'threeLineTable', index: id === 'D06-05' ? 2 : 1, repeatHeader: id === 'D06-05' }
    const cap = { action: 'caption', label: '表', text: '协作性能', index: 1, bookmark: 'TeamResults' }
    const cell = {
      action: 'setCell',
      table: 1,
      index: id === 'D06-06' ? 8 : 9,
      original: id === 'D06-06' ? '85.2%' : '98 s',
      text: id === 'D06-06' ? '86.0%' : '96 s',
    }
    const action = (
      id === 'D06-08' ? [line, cap, cell] : [id === 'D06-07' ? cap : id === 'D06-06' ? cell : line]
    )[Math.floor(k / 2)]
    if (action)
      return k % 2
        ? ['word_compose', { snapshot: last.snapshot, ...action }]
        : [
            'word_objects',
            action === cell ? { kind: 'cells', table: 1, start: 1 } : { kind: 'tables', start: 1 },
          ]
  }
  if (id === 'D09-01')
    return k
      ? '第一章 x_t、y_i、(1) s_i=b-a、(2) e=d^2；第二章 x_t、z=max(p,q)、符号 σ_i、表格 u_k'
      : ['word_blocks', { start: 1 }]
  if (id === 'D09-04' || id === 'D09-05')
    return [
      id === 'D09-04' ? ['word_find', { text: 'x_t', start: 120 }] : ['word_selection', {}],
      ['word_convert_text_equations', { targets: [{ ref: last.ref }] }],
    ][k]
  if (id.startsWith('D09')) {
    const terms = ['s_i=b-a', 'e=d^2', ...(id === 'D09-03' ? ['z=max(p,q)'] : [])]
    if (k < terms.length) return ['word_find', { text: terms[k], start: 0 }]
    if (k === terms.length)
      return [
        'word_convert_text_equations',
        { targets: terms.map((expression, i) => ({ ref: results[i].ref, expression })) },
      ]
  }
}
const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ data: [{ id: 'YCoreFixture', contextWindow: 48000, maxTokens: 4096 }] }))
    return
  }
  let data = ''
  for await (const chunk of req) data += chunk
  const { messages } = JSON.parse(data),
    next = plan(messages)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'fake',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'YCoreFixture',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  send({ role: 'assistant' })
  if (Array.isArray(next)) {
    send({
      tool_calls: [
        {
          index: 0,
          id: 'call_' + messages.length,
          type: 'function',
          function: { name: next[0], arguments: JSON.stringify(next[1]) },
        },
      ],
    })
    send({}, 'tool_calls')
  } else {
    send({ content: next || '已完成' })
    send({}, 'stop')
  }
  res.write(
    'data: ' +
      JSON.stringify({
        id: 'fake',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'YCoreFixture',
        choices: [],
        usage: { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 },
      }) +
      '\n\n',
  )
  res.end('data: [DONE]\n\n')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
let host
try {
  const config = { provider: 'local-smoke', model: 'YCoreFixture' }
  await models.configure(
    {
      ...config,
      mode: 'custom',
      api: 'openai-completions',
      baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
    },
    'synthetic-fixture',
  )
  const batch = {
    id: 'test-' + randomUUID(),
    cases: suite.cases,
    timeout: 300,
    access: 'ask',
    visible: false,
  }
  console.log(batch.id)
  if(process.argv.includes('--timeout-check')){
    c=suite.cases.find(x=>x.id==='D01-03')
    host=new WordHost()
    const control={}
    const task={id:c.id,caseId:c.id,config,started:Date.now(),reply:'',tools:0,trace:[]}
    await execute(task,batch,host,()=>{
      const last=task.trace.at(-1)
      if(last?.kind==='receipt'&&last.name==='word_apply_format')control.stop('TIMEOUT')
    },control)
    if(task.status!=='TIMEOUT'||!task.checks?.some(x=>x.group==='目标'&&x.ok)||!task.timeoutVerdict)
      throw Error('超时后没有保留目标核验 '+task.status+' '+task.error)
    console.log('TIMEOUT · post-write checks retained',task.checks.length)
  } else if (process.argv.includes('--batch')) {
    host = new WordHost()
    c = await import('./batch.mjs')
    await c.verify(host, models, config, root)
  } else if (process.argv.includes('--api')) {
    c = suite.cases.find((x) => x.id === 'D01-03')
    await (await import('./api.mjs')).verify(config)
  } else {
    host = new WordHost()
    for (c of suite.cases) {
      if (process.argv.length > 2 && !process.argv.slice(2).some((s) => c.id.startsWith(s))) continue
      const task = { id: c.id, caseId: c.id, config, started: Date.now(), reply: '', tools: 0, trace: [] }
      turnIndex=0
      await execute(task, batch, host, () => {
        if(c.turns)turnIndex=task.trace.filter(x=>x.kind==='step'&&/^第 \d+ 轮 ·/.test(x.name)).length-1
      }, {})
      console.log(
        c.id,
        task.status,
        task.duration,
        task.error || '',
        task.checks?.filter((x) => !x.ok).map((x) => x.name),
      )
      writeFileSync(resolve(root, 'runs', batch.id, c.id, 'test.json'), JSON.stringify(task))
      if (task.status !== 'PASS') process.exitCode = 1
      else if(c.turns) challenge(c,JSON.parse(readFileSync(resolve(root,'runs',batch.id,c.id,'snapshots.json'),'utf8')))
    }
  }
} finally {
  host?.close()
  server.close()
  await models.close()
}
