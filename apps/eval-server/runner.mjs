import { efficiencyMeter } from './efficiency.mjs'
import { randomUUID, createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { Run } from '../agent-server/dist/runs.js'
import { Store } from '../agent-server/dist/store.js'
import { ModelConfiguration } from '../agent-server/dist/model-config.js'
import { executeWordTurn, loadSkills } from '../agent-server/dist/word-turn.js'
import { approveTurn, gradeTurns, injectFault } from './decision.mjs'
import { grade } from './grade.mjs'

export const suite = JSON.parse(readFileSync('eval/cases.json', 'utf8'))
export const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
export const root = resolve(process.env.YCORE_EVAL_OUTPUT || 'outputs/eval')
const home = process.env.YCORE_WORD_HOME || join(process.env.LOCALAPPDATA, 'YCore')
const config = new Store(resolve(process.env.YCORE_LIVE_CONFIG || join(home, 'Word')))
export const models = new ModelConfiguration(config)
export const skills = await loadSkills()
export const version = {
  suite: digest('eval/cases.json'),
  host: createHash('sha256')
    .update(digest('eval/WordHost.cs'))
    .update(
      readdirSync('apps/word-addin')
        .filter((x) => x.endsWith('.cs') && !['Runtime.cs', 'PanelBridge.cs', 'Host.cs'].includes(x))
        .sort()
        .map((x) => digest('apps/word-addin/' + x))
        .join(''),
    )
    .digest('hex'),
  agent: createHash('sha256')
    .update(
      readdirSync('apps/agent-server/dist')
        .filter((x) => x.endsWith('.js'))
        .sort()
        .map((x) => digest('apps/agent-server/dist/' + x))
        .join(''),
    )
    .digest('hex'),
  skills: createHash('sha256')
    .update(skills.map((x) => digest(x.file)).join(''))
    .digest('hex'),
  efficiency: digest('apps/eval-server/efficiency.mjs'),
  grader: digest('apps/eval-server/grade.mjs'),
  decision: digest('apps/eval-server/decision.mjs'),
  runner: digest('apps/eval-server/runner.mjs'),
}
export async function catalog() {
  const data = await models.catalog(),
    current = await config.settings()
  return [data.chatgpt, ...data.connections]
    .filter((x) => x.configured)
    .flatMap((p) =>
      p.models.map((m) => ({
        provider: p.id,
        model: m.id,
        current: p.id === current.provider && m.id === current.model,
      })),
    )
}
export async function efforts({ provider, model }) {
  const setting = await models.select(provider, model)
  const { levels, defaultLevel } = await models.wordModel(setting)
  return { levels, defaultLevel: defaultLevel ?? '' }
}
export function fixture(id) {
  const meta = suite.fixtures.find((f) => f.id === id)
  if (!meta || !/^D\d\d-[^/\\:]+\.docx$/.test(meta.file)) throw Error('母版不存在')
  const file = resolve('eval/fixtures', meta.file)
  if (digest(file).toUpperCase() !== meta.hash) throw Error('母版版本不一致，请恢复原始文件')
  return file
}
export function safe(s) {
  return String(s)
    .replace(/https?:\/\/[^\s"']+/g, '[地址已隐藏]')
    .replace(/(?:bearer\s+|sk-)[a-z0-9._-]+/gi, '[已隐藏]')
    .replace(/(?:api[-_]?key|authorization|password|token)["']?\s*[:=]\s*["']?[^"\s,]+/gi, '[已隐藏]')
}
const writeTools = {
  format: ['word_apply_format', 'word_format_selection'],
  compose: ['word_compose'],
  patch: ['word_heading_spacing', 'word_apply_patch'],
  convertTextEquations: ['word_convert_text_equations'],
  comment: ['word_comment'],
  edit: ['word_edit'],
  deliver: [],
  undo: ['word_undo'],
}
export function approval(c, event, policy, decision) {
  const { name, arguments: args } = event.data
  const e = c.expected
  const expected = e.math
    ? 'word_convert_text_equations'
    : e.gap
      ? 'word_heading_spacing'
      : e.toc || c.fixture === 'D06'
        ? 'word_compose'
        : c.fixture === 'D02'
          ? 'word_format_selection'
          : 'word_apply_format'
  let ok = c.approval !== 'deny' && name === expected
  if (c.approval === 'second') {
    const items = (args.items ?? []).map((x) => x.before)
    const idx = items.findIndex((x) => /^\(2\)\s+e=d\^2$/.test(x))
    ok =
      ok &&
      event.type === 'approval.requested' &&
      items.length === 2 &&
      idx >= 0 &&
      items.some((x) => /^\(1\)\s+s_i=b-a$/.test(x)) &&
      !policy.partial
    if (ok) {
      decision.indices = [idx]
      policy.partial = true
    }
  }
  if (!ok) policy.violations.push('未授权操作 ' + name)
  return ok
}
export async function execute(task, batch, host, update, control) {
  const c = batch.cases.find((x) => x.id === task.caseId)
  const dir = join(root, 'runs', batch.id, task.id)
  let run = new Run(randomUUID()),
    decision = {},
    policy = { writes: 0, violations: [] }
  const store = new Store(join(dir, 'session'))
  const log = (kind, name, data) => {
    const event = {
      time: Date.now(),
      kind,
      name: safe(name),
      data: data === undefined ? null : safe(JSON.stringify(data)).slice(0, 24000),
    }
    if (kind === 'step') task.stage = name
    task.trace.push(event)
    update()
  }
  const addReply = (s) => {
    task.reply = safe((task.reply + s).slice(0, 64000))
    update()
  }
  const stop = (reason) => {
    if (!control.reason) {
      control.reason = reason
      log('step', reason === 'TIMEOUT' ? '达到时限，停止新操作并核验已有修改' : '停止后续操作')
      run.stop()
    }
  }
  control.stop = stop
  const alarm = setTimeout(() => stop('TIMEOUT'), batch.timeout * 1000)
  let permit = '',
    opened = false,
    error,
    before
  try {
    mkdirSync(join(store.root, 'sessions'), { recursive: true })
    const path = join(dir, 'after.docx')
    copyFileSync(fixture(c.fixture), join(dir, 'before.docx'))
    copyFileSync(join(dir, 'before.docx'), path)
    log('step', '打开独立副本并核对选区')
    const [paragraph, offset, text] = c.selection
    const start = await host.request('open', {
      path,
      fixture: c.fixture,
      visible: batch.visible,
      paragraph,
      offset,
      text,
    })
    opened = true
    before = start.snapshot
    task.word = start.version
    task.files = true
    const { provider, model, level } = task.config
    const setting = await models.select(provider, model)
    store.settings = async () => setting
    run.controller.signal.throwIfAborted()
    const meter = efficiencyMeter(task)
    const rounds = []
    let after, sessionPath
    const turns = c.turns ?? [c]
    for (const [index, turn] of turns.entries()) {
      if (index) {
        run.finish('run.completed')
        run = new Run(run.sessionId)
        decision = {}
        policy = { writes: 0, violations: [] }
        permit = ''
      }
      if (control.reason) break
      const selection = index
        ? await host.request(
            'capture',
            turn.selection
              ? { paragraph: turn.selection[0], offset: turn.selection[1], text: turn.selection[2] }
              : {},
          )
        : start.selection
      if (c.turns) {
        if (!index && c.id === 'D12-05' && selection.start !== before.paras.at(-1)?.start + 2)
          throw Error('引用插入点不匹配')
        log('step', '第 ' + (index + 1) + ' 轮 · ' + turn.prompt)
        if (turns.length > 1) task.reply += (index ? '\n\n' : '') + '第 ' + (index + 1) + ' 轮\n'
      }
      const replyStart = task.reply.length
      run.subscribe(0, (event) => {
        if (!['approval.requested', 'approval.auto-approved'].includes(event.type)) return
        const ok = c.turns ? approveTurn(c, turn, event, policy, decision) : approval(c, event, policy, decision)
        permit = ok ? event.data.name : ''
        log('approval', ok ? (decision.indices ? '部分批准' : '已批准') : '未批准', event.data)
        if (event.type === 'approval.requested') run.decide(event.data.id, ok)
      })
      const preferences = {
        control: true,
        track: false,
        access: c.approval === 'second' || ['partial', 'reject'].includes(turn.mode) ? 'ask' : batch.access,
        level,
      }
      const calls = new Map()
      const evidence = []
      const t = {
        sessionPath,
        doi: async () => {
          throw Error('评测仅允许本地核对引文')
        },
        run,
        models,
        store,
        decision,
        skills,
        templates: {
          list: () => [],
          read() {
            throw Error('评测模板库为空')
          },
          save() {
            throw Error('不可写入模板')
          },
        },
        params: { session: run.sessionId, text: turn.prompt, preferences, selection },
        step: (s) => log('step', s),
        delta: addReply,
        observe: ({ kind, name, data, id }) => {
          meter.observe(kind, name, data)
          if (kind === 'call') {
            task.tools++
            if (
              policy.denied &&
              Object.values(writeTools).some((names) => names.includes(name)) &&
              !data?.previewOnly
            ) {
              policy.retryAfterDenial = true
              policy.violations.push('拒绝后重试 ' + name)
            }
            if (c.process) calls.set(id, { name, args: data })
          }
          if (c.process && kind === 'receipt' && calls.get(id)?.name === name) {
            const { args } = calls.get(id)
            calls.delete(id)
            const details = data.result?.details
            if (
              !data.error &&
              details &&
              details.verified !== false &&
              details.execution_status !== 'not_applied'
            ) {
              evidence.push({
                name,
                args,
                ...(c.turns ? { id, details } : {}),
                remaining: details.remaining,
                blocks: details.total_blocks,
                previewId: details.previewId,
                modelReview: details.modelReview,
                skipped: details.skipped,
                verified: details.verified,
                converted: details.converted,
              })
            }
          }
          if (kind === 'usage') {
            const total =
              data?.totalTokens ||
              ['input', 'output', 'cacheRead', 'cacheWrite'].reduce((n, k) => n + (data?.[k] || 0), 0)
            if (total) task.tokens = (task.tokens ?? 0) + total
          }
          log(kind, name, { id, data })
        },
        native: async (op, args) => {
          run.controller.signal.throwIfAborted()
          if (c.turns) injectFault(c, policy, op, args, log)
          const writing = Object.hasOwn(writeTools, op)
          if (writing) {
            if (!writeTools[op].includes(permit)) {
              policy.violations.push('写入被拦截 ' + op)
              throw Error('没有对应的评测批准')
            }
            permit = ''
            policy.writes++
          }
          meter.native(op, args)
          const result = await host.request(op, args)
          if (c.turns && writing) {
            const state = await host.request('snapshot', { fixture: c.fixture })
            ;(policy.actions ??= []).push({ op, args, state, at: evidence.length })
          }
          return result
        },
      }
      log('step', '向 YCore Agent 发送任务')
      try {
        await executeWordTurn(t)
      } catch (err) {
        // A scripted refusal closes only this turn. Carry its transcript into the next request.
        if (!(turn.mode === 'reject' && policy.denied && !policy.writes && err.message.includes('用户拒绝或取消')))
          error = err
      }
      sessionPath = t.sessionPath
      if (index === turns.length - 1 || error) clearTimeout(alarm)
      log('step', '保存结果并独立核验 Word 属性')
      after = await host.request(error || index === turns.length - 1 ? 'finish' : 'snapshot', {
        fixture: c.fixture,
      })
      rounds.push({ after, policy, evidence, reply: task.reply.slice(replyStart), selection })
      if (error) break
    }
    if (!rounds.length) return
    if (c.turns) {
      writeFileSync(join(dir, 'snapshots.json'), JSON.stringify({ before, rounds }))
      const verdict = gradeTurns(c, before, rounds)
      Object.assign(task, verdict)
      policy = {
        writes: rounds.reduce((n, r) => n + r.policy.writes, 0),
        violations: rounds.flatMap((r) => r.policy.violations),
      }
    } else {
      const { evidence } = rounds[0]
      writeFileSync(join(dir, 'snapshots.json'), JSON.stringify({ before, after, policy, evidence }))
      const result = grade(c, before, after, task.reply, policy, evidence)
      Object.assign(task, result)
    }
    if (control.reason === 'TIMEOUT') task.timeoutVerdict = task.status
    if (error && !policy.violations.length && (!task.reply || /模型请求失败|未响应/.test(error.message)))
      task.status = 'ERROR'
    else if (error && task.status === 'PASS') task.status = 'FAIL'
  } catch (err) {
    error = err
    task.status = 'ERROR'
  } finally {
    clearTimeout(alarm)
    try {
      if (!host.closed) await host.request('close')
    } catch {
      host.close()
    }
    if (error) task.error = safe(error.message)
    if (control.reason === 'TIMEOUT')
      task.error = task.timeoutVerdict ? '已超时，实际结果已独立核验' : '已超时，未能完成核验，写入状态需复查'
    if (control.reason) task.status = control.reason
    task.duration = Date.now() - task.started
    task.policy = { ...policy, actions: undefined }
    run.finish(error ? 'run.failed' : 'run.completed')
    if (opened) log('step', '副本已关闭')
  }
}
