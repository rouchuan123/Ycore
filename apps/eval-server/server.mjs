import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, readFileSync, existsSync, createReadStream, writeFileSync } from 'node:fs'
import { join, resolve, extname } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { catalog, efforts, models, suite, fixture, root, safe, version } from './runner.mjs'
import { isolate } from './isolate.mjs'
import { interrupt, resumeBatch, pending, retryTasks } from './recovery.mjs'
import { appendFileSync } from 'node:fs'

const port = Number(process.env.YCORE_EVAL_PORT || 5174)
const origin = 'http://127.0.0.1:' + port
mkdirSync(root, { recursive: true })
function journal(kind, data = {}) {
  try {
    appendFileSync(
      join(root, 'service.jsonl'),
      JSON.stringify({
        time: new Date().toISOString(),
        kind,
        ...data,
        ...(data.error ? { error: safe(data.error) } : {}),
        ...(data.stderr ? { stderr: safe(data.stderr) } : {}),
      }) + '\n',
    )
  } catch (e) {
    console.error('无法保存运行日志', e.code)
  }
}
process.on('uncaughtExceptionMonitor', (e) => journal('fatal', { error: e.stack || e.message }))
process.on('exit', (code) => journal('exit', { code }))
const db = new DatabaseSync(join(root, 'eval.db'))
db.exec(
  'PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, started INTEGER, summary TEXT);CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,detail TEXT)',
)
const history = () =>
  db
    .prepare('SELECT summary FROM batches ORDER BY started DESC')
    .all()
    .map((x) => JSON.parse(x.summary))
const detail = (id) => JSON.parse(db.prepare('SELECT detail FROM tasks WHERE id=?').get(id)?.detail || 'null')
const clients = new Set()
let batch, control, resume, updateTimer
function notify() {
  if (!updateTimer)
    updateTimer = setTimeout(() => {
      for (const res of clients) res.write('data: refresh\n\n')
      updateTimer = null
    }, 200)
}
function brief(t) {
  if (!Array.isArray(t.trace)) return t
  const { reply, trace, checks, ...other } = t
  const attrs = checks?.filter((x) => x.group === '目标') || []
  return {
    ...other,
    last: trace?.at(-1)?.name,
    correct: attrs.filter((x) => x.ok).length,
    total: attrs.length,
    changed: attrs.filter((x) => x.needed).length,
    fixed: attrs.filter((x) => x.needed && x.ok).length,
    unintended: !!checks?.some((x) => x.group === '保护' && !x.ok),
    issue: checks?.find((x) => !x.ok)?.name,
  }
}
function summary(b) {
  return { ...b, tasks: b.tasks.map(brief) }
}
function save(b, task) {
  db.exec('BEGIN')
  try {
    if (task) db.prepare('INSERT OR REPLACE INTO tasks VALUES (?,?)').run(task.id, JSON.stringify(task))
    db.prepare('INSERT OR REPLACE INTO batches VALUES (?,?,?)').run(b.id, b.started, JSON.stringify(summary(b)))
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  notify()
}
function requireValue(ok, message = '请求参数无效') {
  if (!ok) throw Error(message)
}
async function start(p, selectedTasks) {
  requireValue(!batch, '已有评测正在运行')
  requireValue(Array.isArray(p.models) && p.models.length > 0 && p.models.length <= 12, '请选择模型')
  requireValue(
    Array.isArray(p.ids) && p.ids.length && p.ids.every((id) => suite.cases.some((c) => c.id === id)),
    '请选择评测项',
  )
  requireValue(
    Number.isInteger(p.repeat) &&
      p.repeat >= 1 &&
      p.repeat <= 20 &&
      Number.isInteger(p.timeout) &&
      p.timeout >= 10 &&
      p.timeout <= 1800,
  )
  const selected = suite.cases.filter((c) => p.ids.includes(c.id))
  for (const c of selected) fixture(c.fixture)
  const configs = []
  for (const { provider, model, level } of p.models) {
    requireValue(typeof provider === 'string' && typeof model === 'string')
    const { levels, defaultLevel } = await efforts({ provider, model })
    requireValue(!level || levels.includes(level), '模型不支持该思考强度')
    const config = { provider, model, level: level || defaultLevel }
    requireValue(!configs.some((x) => JSON.stringify(x) === JSON.stringify(config)), '请移除重复模型配置')
    configs.push(config)
  }
  const tasks = selectedTasks
    ? selectedTasks.map((t) => ({
        id: randomUUID(),
        caseId: t.caseId,
        config: t.config,
        repeat: t.repeat,
        status: 'WAIT',
        tools: 0,
        tokens: null,
        reply: '',
        trace: [],
      }))
    : []
  if (!selectedTasks)
    for (let i = 1; i <= p.repeat; i++)
      for (const c of selected)
        for (const config of configs)
          tasks.push({
            id: randomUUID(),
            caseId: c.id,
            config,
            repeat: i,
            status: 'WAIT',
            tools: 0,
            tokens: null,
            reply: '',
            trace: [],
          })
  requireValue(!batch, '已有评测正在运行')
  const git = (args) => {
    try {
      return execFileSync('git', args, {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch {
      return 'unknown'
    }
  }
  const b = {
    id: randomUUID(),
    name: String(p.name || 'Word 基础评测')
      .trim()
      .slice(0, 88),
    started: Date.now(),
    status: 'RUNNING',
    access: p.access === 'full' ? 'full' : 'ask',
    visible: p.visible === true,
    timeout: p.timeout,
    repeat: p.repeat,
    models: configs,
    cases: selected,
    tasks,
    version: {
      ...version,
      git: git(['rev-parse', '--short', 'HEAD']),
      dirty: !!git(['status', '--porcelain']),
      suiteVersion: suite.version,
      fixtures: suite.fixtures.map((f) => f.hash),
      runner: createHash('sha256').update(readFileSync('apps/eval-server/runner.mjs')).digest('hex'),
    },
  }
  return launch(b)
}
function launch(b) {
  requireValue(!batch, '已有评测正在运行')
  save(b)
  batch = b
  journal('batch-start', { batch: b.id, remaining: b.tasks.filter(pending).length })
  void work(b).catch((e) => journal('queue-error', { error: e.stack }))
  return b.id
}
async function recover(p) {
  requireValue(!batch, '已有评测正在运行')
  const source = history().find((b) => b.id === p.id)
  requireValue(source, '评测记录不存在')
  if (p.action === 'retry') {
    const tasks = retryTasks(source, p.filter, p.model)
    const ids = [...new Set(tasks.map((x) => x.caseId))]
    const models = source.models.filter((m) => tasks.some((t) => JSON.stringify(t.config) === JSON.stringify(m)))
    return start({ ...source, name: source.name + ' · 专项复测', ids, models }, tasks)
  }
  const b = resumeBatch(source, suite, version)
  for (const t of b.tasks.filter(pending)) fixture(b.cases.find((c) => c.id === t.caseId).fixture)
  for (const m of b.models) await efforts(m)
  requireValue(history().find((x) => x.id === source.id)?.status === 'INTERRUPTED', '此批次已恢复')
  return launch(b)
}
async function work(b) {
  try {
    for (const t of b.tasks) {
      if (t.status !== 'WAIT') continue
      if (b.status === 'PAUSED') await new Promise((r) => (resume = r))
      if (b.status === 'STOPPING') break
      t.status = 'RUNNING'
      t.started = Date.now()
      control = {}
      save(b, t)
      let checkpoint = 0
      try {
        await isolate(
          t,
          b,
          control,
          (events) => {
            if (events || Date.now() - checkpoint >= 4000) {
              checkpoint = Date.now()
              try {
                save(b, t)
              } catch (e) {
                journal('checkpoint-error', { error: e.message })
              }
            } else notify()
          },
          journal,
        )
      } catch (e) {
        t.status = 'ERROR'
        t.error = safe(e.message)
        t.duration = Date.now() - t.started
      }
      control = null
      save(b, t)
      journal('task-end', { batch: b.id, case: t.caseId, status: t.status, duration: t.duration, error: t.error })
      if (t.files)
        try {
          writeFileSync(join(root, 'runs', b.id, t.id, 'result.json'), JSON.stringify(t, null, 2))
        } catch (e) {
          journal('result-export-error', { case: t.caseId, error: e.message })
        }
    }
    b.status = b.status === 'STOPPING' ? 'CANCELLED' : 'DONE'
  } catch (e) {
    interrupt(b)
    b.error = safe(e.message)
    journal('interrupted', { batch: b.id, error: b.error })
  } finally {
    control = null
    resume = null
    if (b.status === 'CANCELLED') for (const t of b.tasks) if (pending(t)) t.status = 'CANCELLED'
    b.ended = Date.now()
    batch = null
    save(b)
    journal('batch-end', { batch: b.id, status: b.status })
  }
}
function action(p) {
  requireValue(batch && batch.id === p.id, '评测已结束')
  if (p.action === 'pause' && batch.status === 'RUNNING') batch.status = 'PAUSED'
  else if (p.action === 'resume' && batch.status === 'PAUSED') {
    batch.status = 'RUNNING'
    resume?.()
    resume = null
  } else if (p.action === 'stop') {
    batch.status = 'STOPPING'
    control?.stop?.('CANCELLED')
    resume?.()
  } else if (p.action === 'skip' && control && batch.tasks.some((t) => t.id === p.task && t.status === 'RUNNING'))
    control.stop('SKIPPED')
  else throw Error('任务状态已改变')
  save(batch)
}
const web = resolve('apps/eval-web/dist')
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
  )
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  const send = (o) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(o))
  }
  try {
    requireValue(
      req.headers.host === '127.0.0.1:' + port &&
        (!req.headers.origin || req.headers.origin === origin) &&
        (!req.headers['sec-fetch-site'] || ['none', 'same-origin'].includes(req.headers['sec-fetch-site'])),
      '仅限本机页面访问',
    )
    const url = new URL(req.url, origin),
      path = url.pathname,
      q = url.searchParams
    if (req.method === 'POST') {
      requireValue(req.headers.origin === origin && req.headers['content-type'] === 'application/json')
      let raw = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        raw += part
        requireValue(raw.length < 64000)
      }
      const p = JSON.parse(raw)
      if (path === '/api/shutdown') {
        requireValue(!batch, '请先结束评测')
        send({ ok: true })
        void shutdown()
        return
      }
      if (path === '/api/start') return send({ id: await start(p) })
      if (path === '/api/action') {
        if (['continue', 'retry'].includes(p.action)) return send({ id: await recover(p) })
        action(p)
        return send({ ok: true })
      }
      if (path === '/api/efforts') return send(await efforts(p))
      throw Error('未知操作')
    }
    requireValue(req.method === 'GET')
    if (path === '/api/health') return send({ app: 'YCore Eval' })
    if (path === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
      res.write('retry: 1500\ndata: ready\n\n')
      clients.add(res)
      res.on('close', () => clients.delete(res))
      return
    }
    if (path === '/favicon.ico' || path === '/ycore.svg') {
      const svg = path === '/ycore.svg'
      res.setHeader('Content-Type', svg ? 'image/svg+xml' : 'image/x-icon')
      return res.end(readFileSync(svg ? 'assets/YCore.svg' : 'assets/YCore.ico'))
    }
    if (path === '/api/config') return send({ suite, models: await catalog(), version })
    if (path === '/api/history') return send(history().map((b) => (batch?.id === b.id ? summary(batch) : b)))
    if (path === '/api/task') {
      const id = q.get('id')
      const live = batch?.tasks.find((t) => t.id === id && t.trace)
      const t = live || detail(id)
      const item = history()
        .flatMap((b) => b.tasks)
        .find((x) => x.id === id)
      return send(t && item?.status === 'INTERRUPTED' ? { ...t, status: 'INTERRUPTED' } : t)
    }
    if (path === '/api/doc') {
      const f = q.get('fixture'),
        task = q.get('task'),
        id = q.get('id'),
        kind = q.get('kind')
      let file
      if (f) file = fixture(f)
      else {
        requireValue(
          ['before', 'after'].includes(kind) &&
            history().some(
              (b) => b.id === id && b.tasks.some((t) => t.id === task && t.files && t.status !== 'RUNNING'),
            ),
        )
        file = join(root, 'runs', id, task, kind + '.docx')
      }
      requireValue(existsSync(file), '文档不存在')
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      res.setHeader(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(
            f ? suite.fixtures.find((x) => x.id === f).file : task.slice(0, 8) + '-' + kind + '.docx',
          ),
      )
      return createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res)
    }
    requireValue(path === '/' || /^\/assets\/[\w.-]+\.(css|js)$/.test(path), '无此页面')
    const file = join(web, path === '/' ? 'index.html' : path)
    res.setHeader(
      'Content-Type',
      { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[extname(file)] + '; charset=utf-8',
    )
    res.end(readFileSync(file))
  } catch (e) {
    res.statusCode = 400
    send({ error: safe(e.message) })
  }
})
export { server }
server.once('error', async (e) => {
  if (e.code !== 'EADDRINUSE') throw e
  const existing = await fetch(origin + '/api/health', {
    redirect: 'error',
    signal: AbortSignal.timeout(2000),
  })
    .then((r) => r.json())
    .catch(() => null)
  if (existing?.app === 'YCore Eval' && !process.argv.includes('--no-open')) {
    console.log('已启动 YCore Eval  ' + origin)
    spawn('explorer.exe', [origin], { windowsHide: true, stdio: 'ignore' }).unref()
  } else {
    console.error('端口已占用 ' + port)
    process.exitCode = 1
  }
  await models.close()
  db.close()
})
server.listen(port, '127.0.0.1', () => {
  // Only the process holding the loopback port may mark interrupted runs.
  for (const b of history())
    if (['RUNNING', 'PAUSED', 'STOPPING'].includes(b.status)) {
      const last = b.tasks.find((t) => t.status === 'RUNNING')
      journal('unclean-shutdown', { batch: b.id, case: last?.caseId, last: last?.last })
      interrupt(b)
      db.prepare('UPDATE batches SET summary=? WHERE id=?').run(JSON.stringify(b), b.id)
    }
  journal('service-start', { pid: process.pid, port })
  console.log('YCore Eval  ' + origin)
  if (!process.argv.includes('--no-open'))
    spawn('explorer.exe', [origin], { windowsHide: true, stdio: 'ignore' }).unref()
})
setInterval(() => {
  for (const res of clients) res.write(': heartbeat\n\n')
}, 15000).unref()
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
async function shutdown() {
  server.close()
  journal('shutdown-request')
  if (batch) {
    action({ id: batch.id, action: 'stop' })
    while (batch) await new Promise((r) => setTimeout(r, 200))
  }
  await models.close()
  db.close()
  process.exit()
}
