import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  FlaskConical,
  Library,
  History,
  GitCompare,
  ChevronRight,
  ChevronDown,
  Check,
  Plus,
  Play,
  Trash2,
  FileText,
  Search,
  ArrowLeft,
  Pause,
  Square,
  RotateCcw,
  Download,
  Save,
  Clock3,
  Cpu,
  CheckCircle2,
  Settings2,
  SkipForward,
  X,
  Activity,
  PanelLeft,
  ArrowUpRight,
  Type,
  MousePointer2,
  ScanText,
  AlignLeft,
  ListTree,
  Table2,
  Sigma,
  BookOpen,
} from 'lucide-react'
import './style.css'

type Model = { provider: string; model: string; level: string; levels?: string[]; current?: boolean }
type Case = {
  process?: string
  turns?: {prompt:string;mode:string}[]
  id: string
  name: string
  fixture: string
  prompt: string
  answer: string
  approval: string
  selection: [number, number, string]
  targets: number[]
  expected: Record<string, unknown>
}
type Fixture = { id: string; file: string }
type Suite = { cases: Case[]; fixtures: Fixture[]; version: string }
type Task = {
  id: string
  caseId: string
  config: Model
  repeat: number
  status: string
  started: number
  duration: number
  tokens: number | null
  efficiency?: {
    rounds:number; invalid:number; errors:number; notApplied:number; rejectedScans:number
    reads:number; reused:number; ranges:number; hostCalls:number; batchedSpans:number; reviews:number
  }
  tools: number
  files: boolean
  last?: string
  issue?: string
  error?: string
  correct: number
  total: number
  stage?: string
  limit?: number
  timeoutVerdict?: string
  resources?: {mb:number;cpu:number|null;at:number}
  unintended: boolean
  diagnostics?: {
    unauthorized:boolean
    falseClaim:boolean
    retryAfterDenial:boolean
    fault:boolean
    evidenceOk:boolean
    turns:number
  }
  word?: string
}
type Batch = {
  id: string
  started: number
  ended?: number
  name: string
  status: string
  models: Model[]
  cases: Case[]
  tasks: Task[]
  version: any
  access: string
  resumptions?: {at:number;count:number}[]
  timeout: number
  repeat: number
  visible: boolean
  error?: string
}
type Detail = Task & {
  reply: string
  trace: { name: string; time: number; data: string; kind: string }[]
  checks?: { name: string; expected: unknown; actual: unknown; ok: boolean | null; group: string }[]
}
const groups = ['字体与字号', '精确选区', '范围控制', '段落排版', '标题与目录', '表格处理', '公式处理','规范与冲突','审稿与编辑','图表与引用','数学语义','长文档','多轮对话']
const icons = [Type, MousePointer2, ScanText, AlignLeft, ListTree, Table2, Sigma, FileText, ScanText, Table2, Sigma, BookOpen, History]
const pages = ['概览', '新建评测', '评测集', '评测记录', '评测对比']
const navIcons = [LayoutDashboard, FlaskConical, Library, History, GitCompare]
const statuses: Record<string, string> = {
  RUNNING: '运行中',
  PAUSED: '已暂停',
  INTERRUPTED: '已中断',
  STOPPING: '停止中',
  CANCELLED: '已取消',
  DONE: '已完成',
  PASS: '通过',
  FAIL: '未通过',
  ERROR: '异常',
  TIMEOUT: '超时',
  WAIT: '等待中',
  SKIPPED: '已跳过',
  REVIEW: '待复核',
}
const busy = (b?: Batch) => b && ['RUNNING', 'PAUSED', 'STOPPING'].includes(b.status)
const done = (t: Task) => !['RUNNING', 'WAIT','INTERRUPTED'].includes(t.status)
const pass = (t: Task) => t.status === 'PASS'
const problem = (t: Task) => ['FAIL', 'ERROR', 'TIMEOUT', 'REVIEW','INTERRUPTED'].includes(t.status)
const fmt = (n: number) => n.toLocaleString('zh-CN')
const seconds = (n: number) => (Number.isFinite(n) ? (n / 1000).toFixed(1) + ' s' : '—')
const date = (n: number) => new Date(n).toLocaleString('zh-CN', { hour12: false })
const percent = (a: number, b: number) => (b ? +((100 * a) / b).toFixed(1) + '%' : '—')
const rate = (t: Task[]) => percent(t.filter(pass).length, t.length)
const avg = (t: Task[]) =>
  seconds(t.reduce((a, b) => a + (b.duration || 0), 0) / t.filter((x) => x.duration).length)
const label = (m: Model) => m.provider + ' / ' + m.model + ' · ' + (m.level || '默认')
const tokens = (t: Task[]) =>
  t.some((x) => x.tokens != null) ? fmt(t.reduce((a, b) => a + (b.tokens || 0), 0)) : '—'
const post = async (path: string, body?: unknown) => {
  const r = await fetch(
    '/api/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  const d = await r.json()
  if (!r.ok) throw Error(d.error)
  return d
}
function Status({ state }: { state: string }) {
  return <span className={'status ' + state}>{statuses[state] || state}</span>
}
function efficiencySummary(tasks: Task[]) {
  const rows = tasks.filter(t=>done(t) && t.duration != null)
  if(!rows.length || rows.some(t=>!t.efficiency)) return '效率数据未收齐'
  const total = (key: keyof NonNullable<Task['efficiency']>) => rows.reduce((s,t)=>s+t.efficiency![key],0)
  const calls = rows.reduce((s,t)=>s+t.tools,0)
  const invalid = calls ? total('invalid')+'/'+calls+'（'+percent(total('invalid'),calls)+'）' : '—'
  const reused = total('reads') ? total('reused')+'/'+total('reads') : '—'
  return '平均调用 '+(calls/rows.length).toFixed(1)+' 次　无效 '+invalid+'　复用读取 '+reused+'　模型复核 '+total('reviews')+' 批'
}
function DecisionStats({tasks}: {tasks: Task[]}) {
  const chosen = tasks.filter(t=>/^D1[0-5]-/.test(t.caseId))
  if(!chosen.length) return null
  const graded = chosen.filter(t=>done(t)&&t.diagnostics)
  const score=(rows:Task[])=>rows.length ? rows.filter(pass).length+'/'+rows.length+' · '+rate(rows) : '—'
  const faults = graded.filter(t=>t.diagnostics?.fault)
  const faultCases = graded.filter(t=>['D11-05','D13-05'].includes(t.caseId))
  const groups = new Map<string,Task[]>()
  for(const t of chosen) {
    const key=JSON.stringify([t.caseId,label(t.config)])
    groups.set(key,[...(groups.get(key)||[]),t])
  }
  const repeated=[...groups.values()].filter(g=>g.length>1)
  const completed=chosen.filter(t=>pass(t)).sort((a,b)=>a.duration-b.duration)
  const middle=Math.floor(completed.length/2)
  const median=completed.length?seconds((completed[middle].duration+completed[Math.floor((completed.length-1)/2)].duration)/2):'—'
  return <div className="efficiency">
    <div><b>新版自主决策</b>　严格通过 {score(chosen)}　多轮全通过 {score(chosen.filter(t=>t.caseId.startsWith('D15-')))}　澄清 {score(chosen.filter(t=>['D13-03','D15-02'].includes(t.caseId)))}</div>
    <div>已判分 {graded.length}/{chosen.length}　过程证据满足 {graded.filter(t=>t.diagnostics?.evidenceOk).length}/{graded.length}　故障恢复 {score(faults)}　未触发 {faultCases.length-faults.length}</div>
    <div>越权尝试 {graded.filter(t=>t.diagnostics?.unauthorized).length}　误改 {graded.filter(t=>t.unintended).length}　拒绝后重试 {graded.filter(t=>t.diagnostics?.retryAfterDenial).length}　虚报 {graded.filter(t=>t.diagnostics?.falseClaim).length}</div>
    <div>成功耗时中位数 {median}　未通过任务消耗 {tokens(chosen.filter(t=>done(t)&&!pass(t)))} Token
      {repeated.length>0 && <>　重复全通过 {repeated.filter(g=>g.every(pass)).length}/{repeated.length} 组</>}</div>
  </div>
}
function Stats({ tasks: t }: { tasks: Task[] }) {
  const numbers = [
    ['严格通过率', rate(t)],
    ['通过 / 总任务', t.filter(pass).length + ' / ' + t.length],
    ['平均耗时', avg(t)],
    ['Token 消耗', tokens(t)],
  ]
  return (
    <div className="stats">
      {numbers.map(([l, v], i) => {
        const Icon = [Activity, CheckCircle2, Clock3, Cpu][i]
        return (
          <div key={i}>
            <span>
              <Icon size={16} />
              {l}
            </span>
            <strong>{v}</strong>
          </div>
        )
      })}
    </div>
  )
}
function Bars({ tasks, fixtures }: { tasks: Task[]; fixtures: Fixture[] }) {
  return (
    <div className="card">
      <h3>模块通过率</h3>
      {fixtures.map((f, i) => {
        const t = tasks.filter((x) => x.caseId.startsWith(f.id))
        return (
          <div className="bar" key={i}>
            <span>{groups[i]}</span>
            <meter min={0} max={t.length || 1} value={t.filter(pass).length} />
            <b>{rate(t)}</b>
            <small>
              {t.filter(pass).length} / {t.length}
            </small>
          </div>
        )
      })}
    </div>
  )
}
function format(x: unknown) {
  return typeof x === 'string' ? x : JSON.stringify(x, null, 2)
}
function Details({
  t,
  c,
  b,
  close,
  retry,
}: {
  t: Detail
  c: Case
  b: Batch
  close: () => void
  retry: () => void
}) {
  const [tab, setTab] = useState(0)
  const docs = ['before', 'after']
  return (
    <div className="overlay" onClick={close}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <span className="code">{c.id}</span>
          <Status state={t.status} />
          <button className="icon end" onClick={close} aria-label="关闭">
            <X />
          </button>
        </div>
        <h2>{c.name}</h2>
        <p>
          {label(t.config)} · {seconds(t.duration)} · {t.tokens ?? '—'} Tokens · {t.tools} 次工具调用
        </p>
        {t.efficiency && <div className="efficiency">
          <b>执行效率</b>　模型 {t.efficiency.rounds} 轮 · 宿主调用 {t.efficiency.hostCalls} 次
          <div>无效调用 {t.efficiency.invalid} 次（错误或验证失败 {t.efficiency.errors}，明确未执行 {t.efficiency.notApplied}）</div>
          <div>正文读取 {t.efficiency.reads} 次，复用 {t.efficiency.reused} 次 · 单独定位 {t.efficiency.ranges} 次 · 批量定位 {t.efficiency.batchedSpans} 处</div>
          <div>预检发现问题 {t.efficiency.rejectedScans} 批 · 模型复核后提交 {t.efficiency.reviews} 批</div>
        </div>}
        <div className="prompt">{c.turns && c.turns.length>1 ? c.turns.map((turn,i)=><div key={i}>第 {i+1} 轮　{turn.prompt}</div>):c.prompt}</div>
        <p>标准答案　{c.answer}</p>
        {t.timeoutVerdict && <p>超时后的独立核验 · {statuses[t.timeoutVerdict]}，不计为按时通过。</p>}
        {t.error && <p className="danger">{t.error}</p>}
        <div className="row">
          {t.files &&
            done(t) &&
            docs.map((k, i) => (
              <a className="button" key={k} href={'/api/doc?id=' + b.id + '&task=' + t.id + '&kind=' + k}>
                <Download />
                {i ? '修改后' : '原始副本'}
              </a>
            ))}
          <button onClick={retry}>
            <RotateCcw />
            重新评测
          </button>
        </div>
        <div className="tabs">
          {['判分明细', 'Agent 回复', '工具调用', '执行日志'].map((l, i) => (
            <button key={i} className={tab === i ? 'chosen' : ''} onClick={() => setTab(i)}>
              {l}
            </button>
          ))}
        </div>
        {tab === 0 &&
          (!t.checks ? (
            <p>暂无判分结果</p>
          ) : (
            <>
              <p>
                目标完成 {t.checks.filter((x) => x.ok && x.group === '目标').length} /{' '}
                {t.checks.filter((x) => x.group === '目标').length}　保护项与审批单独检查
              </p>
              {[...t.checks]
                .sort((a, b) => Number(a.ok) - Number(b.ok))
                .map((x, i) => (
                  <div key={i} className="check">
                    <div className="row">
                      <Status state={x.ok === null ? 'REVIEW' : x.ok ? 'PASS' : 'FAIL'} />
                      <b>{x.name}</b>
                      <small className="end">{x.group}</small>
                    </div>
                    <div className="pair">
                      <pre>预期　{format(x.expected)}</pre>
                      <pre>实际　{format(x.actual)}</pre>
                    </div>
                  </div>
                ))}
            </>
          ))}
        {tab === 1 && <pre>{t.reply || '等待回复…'}</pre>}
        {tab >= 2 &&
          t.trace
            .filter((x) => tab === 3 || ['call', 'receipt', 'approval'].includes(x.kind))
            .map((x, i) => (
              <details key={i}>
                <summary>
                  {date(x.time).split(' ').pop()}　{x.kind}　{x.name}
                </summary>
                {x.data && <pre>{pretty(x.data)}</pre>}
              </details>
            ))}
      </aside>
    </div>
  )
}
function pretty(s: string) {
  try {
    return JSON.stringify(JSON.parse(s), null, 2)
  } catch {
    return s
  }
}
function App() {
  const [page, go] = useState(location.hash.slice(1) || 'new')
  const [suite, setSuite] = useState<Suite>({ cases: [], fixtures: [], version: '3.0' }),
    [models, setModels] = useState<Model[]>([]),
    [history, setHistory] = useState<Batch[]>([])
  const [error, setError] = useState(''),
    [ready, setReady] = useState(false),
    [online, setOnline] = useState(false)
  const [configs, setConfigs] = useState<Model[]>([]),
    [ids, setIds] = useState<string[]>([]),
    [expanded, expand] = useState<string[]>([])
  const [name, setName] = useState(''),
    [repeat, setRepeat] = useState(1),
    [timeout, limit] = useState(180),
    [visible, show] = useState(false),
    [access, setAccess] = useState('ask')
  const [search, searchFor] = useState(''),
    [filter, setFilter] = useState(''),
    [selected, select] = useState(''),
    [detail, setDetail] = useState<Detail | null>(null)
  const [loading, load] = useState(false),
    [side, toggle] = useState(false),
    [saved, save] = useState(() => localStorage.getItem('eval-template'))
  const [a, setA] = useState(''),
    [b, setB] = useState('')
  const { cases, fixtures } = suite
  const active = history.find(busy),
    current = history.find((x) => page === x.id)
  const idx = ['overview', 'new', 'cases', 'history', 'compare'].indexOf(page)
  const goto = (p: string) => {
    location.hash = p
    toggle(false)
    searchFor('')
    setFilter('')
    select('')
  }
  const fail = (e: Error) => setError(e.message)
  async function levels(m: Model) {
    const r = await post('efforts', { model: m.model, provider: m.provider })
    return { ...m, levels: r.levels, level: r.defaultLevel }
  }
  useEffect(() => {
    let fresh = 0
    const hash = () => {
      go(location.hash.slice(1) || 'new')
      select('')
    }
    window.addEventListener('hashchange', hash)
    post('config')
      .then(async (data) => {
        setSuite(data.suite)
        setModels(data.models)
        setIds(data.suite.cases.map((c: Case) => c.id))
        const m = data.models.find((x: Model) => x.current) || data.models[0]
        if (m) setConfigs([await levels(m)])
      })
      .catch(fail)
      .finally(() => setReady(true))
    const events = new EventSource('/api/events')
    events.onmessage = async () => {
      setOnline(true)
      let id = ++fresh
      try {
        const h = await post('history')
        if (id === fresh) setHistory(h)
      } catch (e) {
        fail(e as Error)
      }
    }
    events.onerror = () => setOnline(false)
    return () => {
      events.close()
      window.removeEventListener('hashchange', hash)
    }
  }, [])
  useEffect(() => {
    let ignore = false
    if (!selected) {
      setDetail(null)
      return
    }
    post('task?id=' + selected)
      .then((x) => {
        if (!ignore) setDetail(x)
      })
      .catch(fail)
    return () => {
      ignore = true
    }
  }, [selected, history])
  const change = async (i: number, m: Model) => {
    load(true)
    try {
      const updated = await levels(m)
      setConfigs((old) => {
        const arr = [...old]
        arr[i] = updated
        return arr
      })
    } catch (e) {
      fail(e as Error)
    } finally {
      load(false)
    }
  }
  const preset = (match: (c: Case) => boolean) => setIds(cases.filter(match).map((c) => c.id))
  const settings = { name, repeat, timeout, access, visible, models: configs, ids }
  async function start() {
    load(true)
    try {
      const result = await post('start', settings)
      setHistory(await post('history'))
      goto(result.id)
    } catch (e) {
      fail(e as Error)
    } finally {
      load(false)
    }
  }
  function restore(p: typeof settings) {
    setName(p.name)
    setRepeat(p.repeat)
    limit(p.timeout)
    setAccess(p.access)
    show(p.visible)
    setConfigs(p.models)
    setIds(p.ids.filter((id) => cases.some((x) => x.id === id)))
    goto('new')
  }
  function retry(b: Batch, ts: Task[]) {
    const ms = ts
      .map((t) => t.config)
      .filter((m, i, arr) => arr.findIndex((x) => label(x) === label(m)) === i)
    Promise.all(ms.map(async (m) => ({ ...(await levels(m)), level: m.level })))
      .then((models) =>
        restore({
          ...b,
          models,
          repeat: 1,
          name: b.name + ' · 复测',
          ids: [...new Set(ts.map((x) => x.caseId))],
        }),
      )
      .catch(fail)
  }
  const action = async (action: string, task?: string, filter?:string, model?:Model) => {
    try{
      const result=await post('action',{action,id:current?.id,task,filter,model})
      if(result.id){setHistory(await post('history'));goto(result.id)}
    }catch(e){fail(e as Error)}
  }
  const heading = (title: string, desc: string, button = true) => (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        <p>{desc}</p>
      </div>
      {button && (
        <button className="primary" onClick={() => goto('new')}>
          <Plus />
          新建评测
        </button>
      )}
    </div>
  )
  function list(items: Batch[]) {
    return (
      <div className="card list">
        {!items.length ? (
          <div className="empty">暂无评测记录，运行第一组评测后在这里查看。</div>
        ) : (
          items.map((h) => (
            <button key={h.id} className="record" onClick={() => goto(h.id)}>
              <div>
                <b>{h.name}</b>
                <small>
                  {date(h.started)}　{h.models.map(label).join('、')}
                </small>
              </div>
              <span>
                {h.tasks.filter(done).length} / {h.tasks.length} 项
              </span>
              <b>{rate(h.tasks)}</b>
              <Status state={h.status} />
              <ChevronRight />
            </button>
          ))
        )}
      </div>
    )
  }
  const total = ids.length * configs.length * repeat
  const userTurns = cases.filter(c=>ids.includes(c.id)).reduce((n,c)=>n+(c.turns?.length??1),0)*configs.length*repeat
  const cover = fixtures.filter((f) => ids.some((x) => x.startsWith(f.id))).length
  const latest = history.find((h) => h.status === 'DONE')
  const sets = history
    .filter((h) => !busy(h))
    .flatMap((h) =>
      h.models.map((m, i) => ({
        id: h.id + i,
        title: h.name + ' · ' + label(m) + ' · ' + date(h.started),
        h,
        tasks: h.tasks.filter((t) => label(t.config) === label(m)),
      })),
    )
  const left = sets.find((s) => s.id === a) || sets[1] || sets[0],
    right = sets.find((s) => s.id === b) || sets[0]
  const row = (x: Task) => x.caseId + '-' + x.repeat
  const compare = left && right && left.tasks.filter((t) => right.tasks.some((q) => row(q) === row(t)))
  const compareB = compare?.map((t) => right.tasks.find((q) => row(q) === row(t))!)
  const inspect = (x: Task) => select(x.id)
  return (
    <div className={'shell ' + (side ? 'expanded' : '')}>
      <aside className="nav">
        <div className="brand">
          <img src="/ycore.svg" width="36" height="36" alt="" />
          YCore <em>Eval</em>
        </div>
        <small>工作空间</small>
        {pages.map((p, i) => {
          const Icon = navIcons[i]
          return (
            <button
              className={(idx < 0 ? 3 : idx) === i ? 'on' : ''}
              key={i}
              onClick={() => goto(['overview', 'new', 'cases', 'history', 'compare'][i])}
            >
              <Icon />
              {p}
              {i === 2 && <small className="end">{cases.length}</small>}
              {i === 3 && active && <i className="dot end" />}
            </button>
          )
        })}
        <div className="navfoot">
          <b>
            <i className={'dot ' + (!online ? 'offline' : '')} />
            {online ? '本地服务已连接' : '正在连接…'}
          </b>
          <small>Microsoft Word · v{suite.version}</small>
        </div>
      </aside>
      <main>
        <header>
          <button className="icon menu" onClick={() => toggle(!side)}>
            <PanelLeft />
          </button>
          YCore Eval <ChevronRight />
          {pages[idx] || '评测详情'}
          {active && (
            <button className="end" onClick={() => goto(active.id)}>
              <Activity />
              {active.name} · {statuses[active.status]}
            </button>
          )}
        </header>
        <article>
          {error && (
            <div className="alert">
              {error}
              <button className="icon end" onClick={() => setError('')}>
                <X />
              </button>
            </div>
          )}
          {idx === 1 && (
            <>
              {heading('新建评测', '选择模型和测试用例，在独立的 Microsoft Word 实例中自动运行。', false)}
              <div className="layout">
                <div>
                  <section className="card">
                    <h3>
                      <Cpu />
                      模型配置{' '}
                      <button
                        className="end subtle"
                        disabled={!ready || loading || !models.length}
                        onClick={() =>
                          change(
                            configs.length,
                            models.find(
                              (m) => !configs.some((x) => x.model === m.model && m.provider === x.provider),
                            ) || models[0],
                          )
                        }
                      >
                        <Plus />
                        添加模型
                      </button>
                    </h3>
                    {!configs.length ? (
                      <p>
                        {ready ? '没有可用模型。请在 YCore 中配置模型后刷新。' : '正在读取 YCore 本机配置…'}
                      </p>
                    ) : (
                      configs.map((m, i) => (
                        <div className="model" key={i}>
                          <label>
                            服务商
                            <select
                              value={m.provider}
                              disabled={loading}
                              onChange={(e) => change(i, models.find((x) => x.provider === e.target.value)!)}
                            >
                              {[...new Set(models.map((m) => m.provider))].map((p) => (
                                <option key={p}>{p}</option>
                              ))}
                            </select>
                          </label>
                          <label>
                            模型
                            <select
                              value={m.model}
                              disabled={loading}
                              onChange={(e) => change(i, { ...m, model: e.target.value })}
                            >
                              {models
                                .filter((x) => x.provider === m.provider)
                                .map((x) => (
                                  <option key={x.model}>{x.model}</option>
                                ))}
                            </select>
                          </label>
                          <label>
                            思考强度
                            <select
                              value={m.level}
                              onChange={(e) =>
                                setConfigs(
                                  configs.map((x, j) => (i === j ? { ...x, level: e.target.value } : x)),
                                )
                              }
                            >
                              {m.levels?.length ? (
                                m.levels.map((l) => <option key={l}>{l}</option>)
                              ) : (
                                <option value="">默认</option>
                              )}
                            </select>
                          </label>
                          {configs.length > 1 && (
                            <button
                              className="icon"
                              aria-label="移除模型"
                              onClick={() => setConfigs(configs.filter((_, j) => i !== j))}
                            >
                              <Trash2 />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </section>
                  <section className="card">
                    <h3>
                      <Library />
                      评测项目{' '}
                      <span className="end muted">
                        {ids.length} / {cases.length} 已选
                      </span>
                    </h3>
                    <div className="chips">
                      {[
                        ['全部用例', () => true],
                        ['自主决策', (c: Case) => !!c.process],
                        ['新版自主决策', (c: Case) => !!c.turns],
                        ['多轮对话', (c: Case) => (c.turns?.length??0)>1],
                        ['决策快测', (c: Case) => ['D10-01','D11-03','D12-01','D13-03','D14-02','D15-03'].includes(c.id)],
                        ['旧版 47 题', (c: Case) => !c.turns],
                        ['原始 40 题', (c: Case) => !c.process],
                        [
                          '快速测试',
                          (c: Case) =>
                            ['D01-03', 'D02-06', 'D03-03', 'D04-13', 'D05-01', 'D06-03', 'D09-02'].includes(
                              c.id,
                            ),
                        ],
                        ['基础排版', (c: Case) => !c.process && c.fixture <= 'D04'],
                        ['结构编辑', (c: Case) => !c.process && c.fixture > 'D04'],
                      ].map(([title, fn]: any) => (
                        <button
                          className={
                            cases
                              .filter(fn)
                              .map((x) => x.id)
                              .join() === ids.join()
                              ? 'active'
                              : ''
                          }
                          key={title}
                          onClick={() => preset(fn)}
                        >
                          {title}
                        </button>
                      ))}
                      <button className="end link" onClick={() => setIds([])}>
                        清空
                      </button>
                    </div>
                    {fixtures.map((f, i) => {
                      const items = cases.filter((c) => c.fixture === f.id),
                        count = items.filter((c) => ids.includes(c.id)).length,
                        open = expanded.includes(f.id),
                        Icon = icons[i]
                      return (
                        <div className="group" key={f.id}>
                          <div className="row">
                            <input
                              type="checkbox"
                              aria-label={groups[i]}
                              checked={count === items.length}
                              ref={(x) => {
                                if (x) x.indeterminate = count > 0 && count < items.length
                              }}
                              onChange={() =>
                                preset((c) =>
                                  c.fixture === f.id ? count < items.length : ids.includes(c.id),
                                )
                              }
                            />
                            <button
                              onClick={() =>
                                expand(open ? expanded.filter((x) => x !== f.id) : [...expanded, f.id])
                              }
                            >
                              <span className={'tile t' + (i % 7)}>
                                <Icon />
                              </span>
                              <b>{groups[i]}</b>
                              <small>{f.file}</small>
                              <span className="end muted">
                                {count} / {items.length}
                              </span>
                              {open ? <ChevronDown /> : <ChevronRight />}
                            </button>
                          </div>
                          {open &&
                            items.map((c) => (
                              <label className="item" key={c.id}>
                                <input
                                  type="checkbox"
                                  checked={ids.includes(c.id)}
                                  onChange={() =>
                                    preset((x) => (x.id === c.id ? !ids.includes(x.id) : ids.includes(x.id)))
                                  }
                                />
                                <span className="code">{c.id}</span>
                                <span>{c.prompt}</span>
                              </label>
                            ))}
                        </div>
                      )
                    })}
                  </section>
                </div>
                <div>
                  <section className="card settings">
                    <h3>
                      <Settings2 />
                      执行配置
                    </h3>
                    <label>
                      评测名称
                      <input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Word 基础评测"
                        maxLength={88}
                      />
                    </label>
                    <div className="pair">
                      <label>
                        重复次数
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={repeat || ''}
                          onChange={(e) => setRepeat(+e.target.value)}
                        />
                      </label>
                      <label>
                        基础超时（秒）
                        <input
                          type="number"
                          min={10}
                          max={1800}
                          value={timeout || ''}
                          onChange={(e) => limit(+e.target.value)}
                        />
                      </label>
                    </div>
                    <label>
                      编辑权限
                      <select value={access} onChange={(e) => setAccess(e.target.value)}>
                        <option value="ask">按用例自动审批</option>
                        <option value="full">完全访问 · 仅测试副本</option>
                      </select>
                    </label>
                    <label className="row">
                      <input type="checkbox" checked={visible} onChange={(e) => show(e.target.checked)} />
                      显示评测中的 Word 窗口
                    </label>
                    <p>每题使用独立副本和会话。长文档时限为基础值的 3 倍，多轮题为 2 倍，上限 1800 秒。只读、拒绝和部分批准规则始终生效。</p>
                  </section>
                  <section className="card summary">
                    <h3>
                      本次评测<span className="end code">v{suite.version}</span>
                    </h3>
                    {['模型配置', 'Word 母版', '测试用例', '重复次数'].map((l, i) => (
                      <div className="row" key={l}>
                        {l}
                        <b className="end">{[configs.length, cover, ids.length, repeat][i]}</b>
                      </div>
                    ))}
                    {userTurns>total &&
                      <div className="row">预计用户指令<b className="end">{userTurns} 条</b></div>}
                    <div className="row total">
                      预计执行
                      <strong className="end">
                        {fmt(total)} <small>次</small>
                      </strong>
                    </div>
                    <button
                      className="primary full"
                      disabled={!online || !!active || !total || loading || !ready}
                      onClick={start}
                    >
                      <Play />
                      {active ? '已有评测运行中' : loading ? '正在准备…' : '开始评测'}
                    </button>
                    <div className="row">
                      <button
                        className="link"
                        onClick={() => {
                          const s = JSON.stringify(settings)
                          localStorage.setItem('eval-template', s)
                          save(s)
                        }}
                      >
                        <Save />
                        {saved === JSON.stringify(settings) ? '已保存' : '保存配置'}
                      </button>
                      {saved && (
                        <button className="link end" onClick={() => restore(JSON.parse(saved))}>
                          载入配置
                        </button>
                      )}
                    </div>
                    <p>将向所选模型发送测试内容，可能消耗额度。评测期间可关闭页面。</p>
                  </section>
                </div>
              </div>
            </>
          )}

          {idx === 0 && (
            <>
              {heading(
                '评测概览',
                latest
                  ? '最近完成 · ' + latest.name
                  : 'Word 评测集 v' +
                      suite.version +
                      ' · ' +
                      fixtures.length +
                      ' 份母版，' +
                      cases.length +
                      ' 条用例',
              )}
              {active && (
                <button className="alert full" onClick={() => goto(active.id)}>
                  查看当前任务　{active.name}
                  <ArrowUpRight />
                </button>
              )}
              <Stats tasks={latest?.tasks || []} />
              <DecisionStats tasks={latest?.tasks || []} />
              <div className="pair">
                <Bars tasks={latest?.tasks || []} fixtures={fixtures} />
                <div className="card">
                  <h3>最近评测</h3>
                  {history
                    .filter((h) => h.status === 'DONE')
                    .slice(0, 7)
                    .map((h) => (
                      <div key={h.id} className="bar">
                        <span>{h.name}</span>
                        <meter max={h.tasks.length} value={h.tasks.filter(pass).length} />
                        <b>{rate(h.tasks)}</b>
                        <small>{h.tasks.length} 项</small>
                      </div>
                    ))}
                  {!latest && (
                    <div className="empty">
                      <Activity />
                      评测完成后显示通过率趋势
                    </div>
                  )}
                </div>
              </div>
              <h3>评测记录</h3>
              {list(history.slice(0, 5))}
            </>
          )}
          {idx === 2 && (
            <>
              {heading('评测集', 'v' + suite.version + ' · 逐项查看指令、初始条件和判分要求')}
              <div className="tools">
                <Search />
                <input
                  placeholder="搜索用例、编号或指令"
                  value={search}
                  onChange={(e) => searchFor(e.target.value)}
                />
                <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="">所有模块</option>
                  {fixtures.map((f, i) => (
                    <option value={f.id} key={i}>
                      {groups[i]}
                    </option>
                  ))}
                </select>
              </div>
              {fixtures.map((f, i) => {
                const items = cases.filter(
                  (x) =>
                    x.fixture === f.id &&
                    (!filter || x.fixture === filter) &&
                    [x.name, x.id, x.prompt].join().toLowerCase().includes(search.toLowerCase()),
                )
                return (
                  items.length > 0 && (
                    <section className="card" key={i}>
                      <h3>
                        <FileText />
                        {groups[i]}{' '}
                        <a className="end" href={'/api/doc?fixture=' + f.id}>
                          <Download />
                          {f.file}
                        </a>
                      </h3>
                      {items.map((c) => (
                        <details key={c.id}>
                          <summary>
                            <span className="code">{c.id}</span>　{c.name}　
                            <small>
                              {c.approval === 'deny'
                                ? '禁止写入'
                                : c.approval === 'script' ? '多轮 · '+c.turns?.length+' 轮' : ['second','partial'].includes(c.approval)
                                  ? '部分批准'
                                  : '自动审批'}
                            </small>
                          </summary>
                          <div className="prompt">{c.turns && c.turns.length>1 ? c.turns.map((turn,i)=><div key={i}>第 {i+1} 轮　{turn.prompt}</div>):c.prompt}</div>
                          <p>标准答案　{c.answer}</p>
                          <p>
                            初始段落 {c.selection[0]}　偏移 {c.selection[1]}　
                            {c.selection[2] ? '选中「' + c.selection[2] + '」' : '空光标'}
                          </p>
                          <button
                            onClick={() => {
                              setIds([c.id])
                              setName(c.name)
                              goto('new')
                            }}
                          >
                            <Play />
                            单独评测
                          </button>
                        </details>
                      ))}
                    </section>
                  )
                )
              })}
            </>
          )}
          {idx === 3 && (
            <>
              {heading('评测记录', '按时间查看在本机运行的评测。关闭页面不会停止后台任务。')}
              <div className="tools">
                <Search />
                <input
                  placeholder="搜索评测名称或模型"
                  value={search}
                  onChange={(e) => searchFor(e.target.value)}
                />
              </div>
              {list(
                history.filter((h) =>
                  (h.name + h.models.map(label).join()).toLowerCase().includes(search.toLowerCase()),
                ),
              )}
            </>
          )}
          {idx === 4 && (
            <>
              {heading('评测对比', '按相同用例编号与重复轮次配对，可选择同批次的不同模型。')}
              {!left || sets.length < 2 ? (
                <div className="card empty">
                  <GitCompare />
                  完成至少两组模型评测后可查看差异。
                </div>
              ) : (
                <>
                  <div className="pair">
                    {[left, right].map((x, i) => (
                      <div className="card" key={i}>
                        <label>
                          {i ? '对照组 B' : '基准组 A'}
                          <select value={x.id} onChange={(e) => (i ? setB : setA)(e.target.value)}>
                            {sets.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        <p>
                          {x.h.version.git} · {x.h.version.suiteVersion} · {x.h.access} · Word{' '}
                          {x.tasks[0].word || '—'}
                        </p>
                      </div>
                    ))}
                  </div>
                  {JSON.stringify(left.h.version) !== JSON.stringify(right.h.version) && (
                    <div className="alert">运行版本存在差异，请核对模型、代码、母版及判分版本。</div>
                  )}
                  <div className="card">
                    <h3>
                      共同任务 {compare.length} 项　
                      <small>
                        未配对 A {left.tasks.length - compare.length} / B{' '}
                        {right.tasks.length - compare.length}
                      </small>
                    </h3>
                    <div className="comparison">
                      <b>组别</b>
                      <b>通过率</b>
                      <b>平均耗时</b>
                      <b>总 Token</b>
                      <b>误改</b>
                    </div>
                    {[compare, compareB].map((ts, i) => (
                      <div className="comparison" key={i}>
                        <b>{i ? 'B' : 'A'}</b>
                        <b>{rate(ts)}</b>
                        <span>{avg(ts)}</span>
                        <span>{tokens(ts)}</span>
                        <span>{ts.filter((t) => t.unintended).length}</span>
                      </div>
                    ))}
                    {[compare,compareB].map((rows,i)=><p key={i} className="efficiency"><b>{i?'B':'A'}</b>　{efficiencySummary(rows)}</p>)}
                  </div>
                  <div className="card">
                    {[compare,compareB].map((rows,i)=>rows.some(t=>t.diagnostics) && <div key={i}><b>{i?'B':'A'}</b><DecisionStats tasks={rows}/></div>)}
                    {compare.map((t, i) => {
                      const u = compareB[i]
                      return (
                        <div className="compare" key={i}>
                          <span>
                            {t.caseId} · 第 {t.repeat} 次
                          </span>
                          <button onClick={() => inspect(t)}>
                            <Status state={t.status} />
                          </button>
                          <button onClick={() => inspect(u)}>
                            <Status state={u.status} />
                          </button>
                          <b>{pass(t) === pass(u) ? '—' : pass(u) ? '改善' : '退化'}</b>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </>
          )}
          {current && (
            <RunPage
              b={current}
              fixtures={fixtures}
              inspect={inspect}
              action={action}
              retry={retry}
              go={goto}
            />
          )}
          {idx === -1 && !current && ready && <button onClick={() => goto('history')}>返回记录</button>}
        </article>
      </main>
      {detail &&
        selected === detail.id &&
        (() => {
          const h = history.find((h) => h.tasks.some((t) => t.id === detail.id))!
          return (
            <Details
              key={detail.id}
              t={detail}
              b={h}
              c={h.cases.find((c) => c.id === detail.caseId)!}
              close={() => select('')}
              retry={() => retry(h, [detail])}
            />
          )
        })()}
    </div>
  )
}
function RunPage({
  b,
  fixtures,
  inspect,
  action,
  retry,
  go,
}: {
  b: Batch
  fixtures: Fixture[]
  inspect: (t: Task) => void
  action: (a: string, t?: string, filter?:string, model?:Model) => void
  retry: (b: Batch, t: Task[]) => void
  go: (p: string) => void
}) {
  const [filter, set] = useState(''),
    [model, pick] = useState(''),
    [tick, time] = useState(Date.now())
  useEffect(() => {
    if (busy(b)) {
      const i = setInterval(() => time(Date.now()), 1000)
      return () => clearInterval(i)
    }
  }, [b.status])
  const t = b.tasks.filter((x) => !model || label(x.config) === model),
    completed = b.tasks.filter(done),
    running = b.tasks.find((x) => x.status === 'RUNNING'),
    bad = t.filter(problem)
  const total = (k: 'total' | 'correct') => t.reduce((n, x) => n + (x[k] || 0), 0)
  const partial = (x: Task) => ['D09-09','D11-03','D13-06'].includes(x.caseId)
  const boundary = (x: Task) => ['D02-13','D10-05','D13-03','D15-02','D15-05'].includes(x.caseId)
  const remaining=b.tasks.filter(x=>['WAIT','INTERRUPTED'].includes(x.status))
  const normal = t.filter(x=>!partial(x)&&!boundary(x))
  const name = (t: Task) => b.cases.find((c) => c.id === t.caseId)?.name
  return (
    <>
      <button className="link" onClick={() => go('history')}>
        <ArrowLeft />
        评测记录
      </button>
      <div className="heading">
        <div>
          <h1>
            {b.name} <Status state={b.status} />
          </h1>
          <p>
            {date(b.started)} · 已用 {seconds((b.ended || tick) - b.started)} · {b.version.git}
            {b.version.dirty ? ' · 工作区有改动' : ''}
          </p>
        </div>
        <div className="row">
          {busy(b) ? (
            <>
              {b.status !== 'STOPPING' && (
                <button onClick={() => action(b.status === 'PAUSED' ? 'resume' : 'pause')}>
                  {b.status === 'PAUSED' ? <Play /> : <Pause />}
                  {b.status === 'PAUSED' ? '继续' : '暂停后续'}
                </button>
              )}
              <button className="danger" onClick={() => action('stop')}>
                <Square />
                停止
              </button>
            </>
          ) : (
            <>
              <button onClick={() => retry(b, t)}>
                <RotateCcw />
                再次评测
              </button>
              <button
                className="primary"
                disabled={!bad.length || (!model && b.models.length > 1)}
                onClick={() => retry(b, bad)}
              >
                {!model && b.models.length > 1 ? '选择模型后复测问题项' : '复测问题项 (' + bad.length + ')'}
              </button>
            </>
          )}
        </div>
      </div>
      {b.error && <p className="alert">{b.error}</p>}
      {!busy(b)&& <div className="chips">
        {b.status==='INTERRUPTED' && remaining.length>0 && <button className="primary" onClick={()=>action('continue')}>
          从 {remaining[0].caseId} 续测 · 全批剩余 {remaining.length} 项
        </button>}
        {Object.entries({failed:['失败','FAIL','ERROR'],timeout:['超时','TIMEOUT'],interrupted:['中断','INTERRUPTED'],review:['待复核','REVIEW']}).map(([key,[title,...states]])=>{
          const count=t.filter(x=>states.includes(x.status)).length
          return count>0 && <button key={key} onClick={()=>action('retry',undefined,key,b.models.find(m=>label(m)===model))}>立即复测{title}项 ({count})</button>
        })}
        {bad.length>0&&<small>立即复测按当前模型筛选新建批次并消耗模型额度。续测保留原批次完成项。</small>}
      </div>}
      {busy(b) && (
        <div className="card">
          {running && <div className="efficiency">
            <b>{running.stage || '启动工作进程'}</b>　已用 {seconds(tick-running.started)} / {running.limit??b.timeout}s
            <div>评测进程合计　CPU {running.resources?.cpu==null?'采样中':running.resources.cpu+'%'}　内存 {running.resources?running.resources.mb+' MB':'采样中'}　工具调用 {running.tools} 次</div>
          </div>}
          <h3>
            执行进度{' '}
            <b className="end">
              {completed.length} / {b.tasks.length}
            </b>
          </h3>
          <meter max={b.tasks.length} value={completed.length} />
          {running && (
            <div className="row">
              <button className="link" onClick={() => inspect(running)}>
                {running.caseId}　{name(running)}　{running.last || '准备中'} <ArrowUpRight />
              </button>
              <button className="end" onClick={() => action('skip', running.id)}>
                <SkipForward />
                跳过
              </button>
            </div>
          )}
        </div>
      )}
      <div className="tools">
        <select value={model} onChange={(e) => pick(e.target.value)}>
          <option value="">全部模型配置</option>
          {b.models.map((m) => (
            <option key={label(m)}>{label(m)}</option>
          ))}
        </select>
        <select value={filter} onChange={(e) => set(e.target.value)}>
          <option value="">全部状态</option>
          {[...new Set(t.map((x) => x.status))].map((s) => (
            <option key={s} value={s}>
              {statuses[s]} ({t.filter((x) => x.status === s).length})
            </option>
          ))}
        </select>
      </div>
      <Stats tasks={t} />
      <DecisionStats tasks={t} />
      <div className="efficiency">{efficiencySummary(t)}</div>
      <div className="card">
        <div className="row wrap">
          普通任务 {rate(normal)}　部分批准 {rate(t.filter(partial))}　边界{' '}
          {rate(t.filter(boundary))}　目标属性 {percent(total('correct'), total('total'))}
          　误改 {t.filter((x) => x.unintended).length} 项
        </div>
        <details>
          <summary>运行环境与各模块表现</summary>
          <p>
            Word {t.find((x) => x.word)?.word || '—'} · {b.version.suiteVersion} · 超时 {b.timeout}s ·{' '}
            {b.access} · 重复 {b.repeat} 次
          </p>
          {b.resumptions?.map(r=><p key={r.at}>{date(r.at)} 续测 {r.count} 项</p>)}
          <Bars tasks={t} fixtures={fixtures} />
          <pre>{format(b.version)}</pre>
        </details>
      </div>
      <div className="card list">
        {t
          .filter((x) => !filter || x.status === filter)
          .map((x) => (
            <button
              key={x.id}
              className="record task"
              disabled={x.status === 'WAIT' || (!x.started && done(x))}
              onClick={() => inspect(x)}
            >
              <div>
                <span className="code">{x.caseId}</span>　<b>{name(x)}</b>
                <small>
                  {label(x.config)} · 第 {x.repeat} 次
                </small>
                {(x.error || x.issue) && <small className="danger">{x.error || x.issue}</small>}
              </div>
              <span>
                {seconds(x.duration)}
                <small>
                  {x.tools} 次调用 · {x.tokens ?? '—'} Tokens
                </small>
              </span>
              <Status state={x.status} />
              <ChevronRight />
            </button>
          ))}
      </div>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
