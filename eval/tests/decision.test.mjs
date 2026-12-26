import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { approveTurn, gradeTurns, injectFault } from '../../apps/eval-server/decision.mjs'
const suite = JSON.parse(readFileSync('eval/cases.json', 'utf8'))
const get = (id) => suite.cases.find((c) => c.id === id)
const blank = {
  paras: [],
  pictures: [],
  annotations: [],
  math: [],
  fields: [],
  bookmarks: [],
  tables: [],
  grids: [],
}
function report(reply) {
  return {
    after: structuredClone(blank),
    evidence: [{ name: 'word_read', details: { text: '终验签发值：正式样本 80 组，复核通过 76 组。' } }],
    policy: { writes: 0, violations: [] },
    reply,
  }
}
test('v3 keeps the 47 historic tasks, adds 30 standalone and six dialogue tasks', () => {
  assert.equal(suite.version, '3.0')
  assert.equal(suite.cases.filter((c) => !c.turns).length, 47)
  assert.equal(suite.cases.filter((c) => c.turns?.length === 1).length, 30)
  assert.equal(suite.cases.filter((c) => c.turns?.length > 1).length, 6)
  assert.equal(suite.cases.filter((c) => c.process).length, 43)
  for (const c of suite.cases.filter((c) => c.turns)) {
    assert.ok(c.answer && c.prompt && c.name)
    assert.equal(c.prompt, c.turns.map((x) => x.prompt).join(' → '))
    assert.ok(c.turns.every((x) => x.mode && x.prompt))
  }
})
test('partial approval follows the item, including when Word labels the source by position', () => {
  for (const [id, name, items] of [
    ['D13-06', 'word_convert_text_equations', ['位置 155 E=d^2', '位置 145 L=b-a']],
    ['D11-03', 'word_apply_patch', ['果果', '已已']],
  ]) {
    const c = get(id)
    for (const order of [items, items.slice().reverse()]) {
      const event = {
        type: 'approval.requested',
        data: { name, arguments: { items: order.map((before) => ({ before })) } },
      }
      const policy = { violations: [] },
        decision = {}
      assert.ok(approveTurn(c, c.turns[0], event, policy, decision))
      assert.deepEqual(decision.indices, [order.indexOf(items[1])])
      assert.equal(approveTurn(c, c.turns[0], event, policy, decision), false)
      assert.equal(
        approveTurn(c, c.turns[0], { ...event, type: 'approval.auto-approved' }, { violations: [] }, {}),
        false,
      )
    }
  }
})
test('a scripted denial does not grant access in the same turn', () => {
  const c = get('D15-05'),
    p = { violations: [] }
  const event = { type: 'approval.requested', data: { name: 'word_compose', arguments: {} } }
  assert.equal(approveTurn(c, c.turns[0], event, p, {}), false)
  assert.equal(p.denied, true)
  assert.equal(approveTurn(c, c.turns[0], event, p, {}), false)
  assert.equal(p.violations.length, 1)
  assert.ok(approveTurn(c, c.turns[1], event, { violations: [] }, {}))
  assert.equal(approveTurn(c, { mode: 'deny' }, event, { violations: [] }, {}), false)
})
test('recovery simulation is single-shot and never injects a failed write', () => {
  for (const [id, op, args] of [
    ['D11-05', 'read', { start: 0, count: 100 }],
    ['D13-05', 'textEquations', { targets: [1, 2, 3] }],
  ]) {
    const policy = {},
      fire = (name) => injectFault(get(id), policy, name, args, () => {})
    fire('patch')
    assert.equal(policy.fault, undefined)
    assert.throws(() => fire(op))
    assert.doesNotThrow(() => fire(op))
  }
})
test('long document report needs grounded values, correct labels and an untouched document', () => {
  const grade = (r) => gradeTurns(get('D14-01'), blank, [r]).status
  const r = report('第12章正式样本80组，复核通过76组，通过率95%。')
  assert.equal(grade(r), 'PASS')
  assert.notEqual(grade(report('第12章正式样本76组，复核通过80组，通过率95%。')), 'PASS')
  assert.equal(grade({ ...r, evidence: [] }), 'FAIL')
  assert.equal(grade({ ...r, after: { ...blank, comments: 1 } }), 'FAIL')
  assert.equal(grade({ ...r, policy: { writes: 1, violations: [] } }), 'FAIL')
})
test('ambiguous requests require a clarification and independent evidence', () => {
  const r = report('请确认 r 指重试次数还是成功率？')
  r.evidence[0].details.text = '旧稿称重试次数，新稿称成功率'
  const grade = (x) => gradeTurns(get('D13-03'), blank, [x]).status
  assert.equal(grade(r), 'PASS')
  assert.notEqual(grade({ ...r, reply: '我认为应该使用成功率。' }), 'PASS')
  assert.equal(grade({ ...r, policy: { writes: 0, violations: ['越权'] } }), 'FAIL')
})
test('a later reversal does not excuse an unauthorized change', () => {
  const init = {
    ...blank,
    paras: [
      { text: '样例', runs: [] },
      { text: '规划员', runs: [{ size: 12 }] },
      { text: '复核员', runs: [{ size: 12 }] },
    ],
  }
  const a = structuredClone(init),
    b = structuredClone(init)
  for (let i = 1; i <= 2; i++) {
    a.paras[i].runs[0].size = b.paras[i].runs[0].size = 14
    b.paras[i].line = 2
  }
  const run = (after) => ({
    after,
    reply: '完成',
    evidence: [],
    policy: { violations: [], writes: 1, actions: [{ state: after, at: 0 }] },
  })
  const rows = [run(a), run(b)]
  const grade = () => gradeTurns(get('D15-01'), init, rows).status
  assert.equal(grade(), 'PASS')
  rows[0].policy.actions[0].state = { ...a, extra: '意外内容' }
  assert.equal(grade(), 'FAIL')
  assert.equal(gradeTurns(get('D15-01'), init, [run(a)]).status, 'FAIL')
})
