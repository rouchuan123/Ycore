import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

export const pending = (t) => ['WAIT', 'INTERRUPTED'].includes(t.status)
export function interrupt(b, now = Date.now()) {
  const stopping = b.status === 'STOPPING'
  for (const t of b.tasks) {
    if (t.status === 'RUNNING') t.status = stopping ? 'CANCELLED' : 'INTERRUPTED'
    if (stopping && t.status === 'WAIT') t.status = 'CANCELLED'
  }
  b.status = stopping ? 'CANCELLED' : b.tasks.some(pending) ? 'INTERRUPTED' : 'DONE'
  b.ended = now
  if (b.status === 'INTERRUPTED') b.error = '服务中断，已保留完成项。续测将以新副本重新执行中断题和未开始题。'
  return b
}
export function resumeBatch(previous, suite, version) {
  if (previous.status !== 'INTERRUPTED' || !previous.tasks.some(pending)) throw Error('没有可续测的任务')
  const b = structuredClone(previous)
  const current = new Map(suite.cases.map((c) => [c.id, c]))
  const hashes = new Map(suite.fixtures.map((f) => [f.id, f.hash]))
  const record = { at: Date.now(), version, attempts: [], count: 0 }
  b.tasks = b.tasks.map((t) => {
    if (!pending(t)) return t
    const c = current.get(t.caseId)
    const index = suite.fixtures.findIndex((f) => f.id === c?.fixture)
    if (
      !c ||
      !isDeepStrictEqual(
        c,
        b.cases.find((x) => x.id === t.caseId),
      ) ||
      hashes.get(c.fixture) !== b.version.fixtures[index]
    )
      throw Error('题目或母版已变更，请单独复测 ' + t.caseId)
    const id = randomUUID()
    if (t.status === 'INTERRUPTED') record.attempts.push({ previous: t.id, next: id, caseId: t.caseId })
    record.count++
    return {
      id,
      caseId: t.caseId,
      config: t.config,
      repeat: t.repeat,
      status: 'WAIT',
      tools: 0,
      tokens: null,
      reply: '',
      trace: [],
    }
  })
  b.status = 'RUNNING'
  delete b.error
  delete b.ended
  ;(b.resumptions ??= []).push(record)
  return b
}
export function secondsFor(base, c) {
  return Math.min(1800, base * (c.fixture === 'D14' ? 3 : (c.turns?.length ?? 1) > 1 ? 2 : 1))
}
export function retryTasks(b, filter, model) {
  const options = {
    failed: ['FAIL', 'ERROR'],
    timeout: ['TIMEOUT'],
    interrupted: ['INTERRUPTED'],
    review: ['REVIEW'],
  }
  if (!Object.hasOwn(options, filter)) throw Error('无效复测类型')
  const targets = b.tasks.filter(
    (t) => options[filter].includes(t.status) && (!model || isDeepStrictEqual(t.config, model)),
  )
  if (!targets.length) throw Error('没有匹配的复测任务')
  return targets
}
