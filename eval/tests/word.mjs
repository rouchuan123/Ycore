// Scripted loopback model. Exercises real SDK, approval, Word engine and grader, never an external API.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs'
import { WordHost } from '../../apps/eval-server/word.mjs'
process.env.NO_PROXY = '127.0.0.1'
process.env.YCORE_LIVE_CONFIG = mkdtempSync(resolve('tmp/eval/config-'))
mkdirSync('outputs/eval/runs', { recursive: true })
process.env.YCORE_EVAL_OUTPUT = mkdtempSync(resolve('outputs/eval/runs/self-test-'))
const { execute, models, suite, root } = await import('../../apps/eval-server/runner.mjs')
let c
function plan(messages) {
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
    k = results.length,
    id = c.id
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
  if (rules)
    return [
      ['word_audit_format', rules],
      ['word_apply_format', { plan: last.plan }],
    ][k]
  if (font[id] && !k) return ['word_format_selection', { apply: true, font: font[id] }]
  if (id === 'D02-13') return '目前不支持修改选区字号。'
  if (id === 'D05-01')
    return k
      ? '内置标题 1 研究背景 1.1 任务依赖 1.1.1 共享状态，候选标题 2 协作调度 2.1 并行分工 2.1.1 结果汇合'
      : ['word_outline', { start: 0 }]
  if (id === 'D05-07' && !k) return ['word_heading_spacing', { spaces: 2 }]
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
      : ['word_scan_math', { scope: 'all' }]
  if (id === 'D09-04' || id === 'D09-05')
    return [
      id === 'D09-04' ? ['word_find', { text: 'x_t', start: 120 }] : ['word_selection', {}],
      ['word_convert_text_equations', { targets: [{ ref: last.ref }] }],
    ][k]
  if (id.startsWith('D09') && !k)
    return ['word_convert_text_equations', { scope: id === 'D09-03' ? 'display' : 'numbered' }]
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
    timeout: 120,
    access: 'ask',
    visible: false,
  }
  console.log(batch.id)
  if (process.argv.includes('--api')) {
    c = suite.cases.find((x) => x.id === 'D01-03')
    await (await import('./api.mjs')).verify(config)
  } else {
    host = new WordHost()
    for (c of suite.cases) {
      if (process.argv.length > 2 && !process.argv.slice(2).some((s) => c.id.startsWith(s))) continue
      const task = { id: c.id, caseId: c.id, config, started: Date.now(), reply: '', tools: 0, trace: [] }
      await execute(task, batch, host, () => {}, {})
      console.log(
        c.id,
        task.status,
        task.duration,
        task.error || '',
        task.checks?.filter((x) => !x.ok).map((x) => x.name),
      )
      writeFileSync(resolve(root, 'runs', batch.id, c.id, 'test.json'), JSON.stringify(task))
      if (task.status !== 'PASS') process.exitCode = 1
    }
  }
} finally {
  host?.close()
  server.close()
  await models.close()
}
