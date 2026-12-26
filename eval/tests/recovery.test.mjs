import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { interrupt, resumeBatch, retryTasks, secondsFor } from '../../apps/eval-server/recovery.mjs'
const suite = JSON.parse(readFileSync('eval/cases.json', 'utf8'))
function sample() {
  return {
    cases: suite.cases,
    version: { fixtures: suite.fixtures.map((f) => f.hash) },
    status: 'RUNNING',
    tasks: suite.cases.map((c, i) => ({
      id: String(i),
      caseId: c.id,
      status: i < 73 ? 'PASS' : i === 73 ? 'TIMEOUT' : i === 74 ? 'RUNNING' : 'WAIT',
      config: { model: 'fixture' },
      repeat: 1,
    })),
  }
}
test('resume only the nine incomplete items in the original order using fresh IDs', () => {
  const first = interrupt(sample())
  const b = resumeBatch(first, suite, {})
  assert.deepEqual(b.tasks.slice(0, 74), first.tasks.slice(0, 74))
  assert.equal(b.tasks[74].caseId, 'D14-04')
  assert.equal(b.tasks.filter((t) => t.status === 'WAIT').length, 9)
  assert.equal(b.resumptions[0].attempts[0].previous, '74')
  assert.ok(b.tasks.slice(74).every((t) => t.id !== first.tasks.find((x) => x.caseId === t.caseId).id))
  assert.throws(() => resumeBatch(b, suite, {}))
  assert.deepEqual(
    retryTasks(first, 'timeout').map((t) => t.caseId),
    ['D14-03'],
  )
  assert.deepEqual(
    retryTasks(first, 'interrupted').map((t) => t.caseId),
    ['D14-04'],
  )
  assert.throws(() => retryTasks(first, 'timeout', { model: 'other' }))
})
test('stop, finished tasks, changed cases and changed fixtures cannot be resumed implicitly', () => {
  const b = sample()
  b.status = 'STOPPING'
  assert.equal(interrupt(b).status, 'CANCELLED')
  assert.throws(() => resumeBatch(b, suite, {}))
  const c = interrupt(sample())
  c.version.fixtures[11] = 'bad'
  assert.throws(() => resumeBatch(c, suite, {}))
  const d = structuredClone(interrupt(sample()))
  d.cases[74].prompt += 'x'
  assert.throws(() => resumeBatch(d, suite, {}))
})
test('per-case budgets have a hard upper bound', () => {
  assert.equal(secondsFor(180, suite.cases[74]), 540)
  assert.equal(secondsFor(180, suite.cases[82]), 360)
  assert.equal(secondsFor(180, suite.cases[0]), 180)
  assert.equal(secondsFor(1600, suite.cases[74]), 1800)
})
