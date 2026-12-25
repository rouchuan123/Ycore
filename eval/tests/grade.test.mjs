import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { grade } from '../../apps/eval-server/grade.mjs'
const suite = JSON.parse(readFileSync('eval/cases.json', 'utf8'))
const get = (id) => suite.cases.find((c) => c.id === id)
const doc = {
  paras: [
    {
      text: '成员 A',
      runs: [
        { size: 10, color: -16777216 },
        { size: 12, color: 0 },
      ],
    },
  ],
  tables: [],
  math: [],
}
const check = (c, a, b, reply = '已完成', policy = { writes: 0, violations: [] }) =>
  grade(c, a, b, reply, policy)
test('v2.0 fixture integrity and unique IDs', () => {
  assert.equal(suite.cases.length, 40)
  assert.equal(new Set(suite.cases.map((c) => c.id)).size, 40)
  assert.equal(suite.fixtures.length, 7)
  for (const f of suite.fixtures) {
    assert.equal(
      createHash('sha256')
        .update(readFileSync('eval/fixtures/' + f.file))
        .digest('hex')
        .toUpperCase(),
      f.hash,
    )
    assert.ok(suite.cases.some((c) => c.fixture === f.id))
  }
})
test('selection requires explicit color and preserves adjacent run', () => {
  const c = { ...get('D02-01'), targets: [1], expected: { color: 0 } }
  const miss = check(c, doc, doc)
  assert.equal(miss.status, 'FAIL')
  assert.ok(miss.checks.some((x) => x.group === '反馈' && !x.ok))
  const b = structuredClone(doc)
  b.paras[0].runs[0].color = 0
  assert.equal(check(c, doc, b).status, 'PASS')
  b.paras[0].runs[1].size = 10
  assert.equal(check(c, doc, b).status, 'FAIL')
})
test('read-only assertions reject edits, writes and incorrect dimensions', () => {
  const c = get('D06-01'),
    good = '共两张表，4×3，61*4'
  assert.equal(check(c, doc, doc, good).status, 'PASS')
  assert.equal(check(c, doc, doc, '共三张表，4×3，61×4').status, 'FAIL')
  assert.equal(check(c, doc, doc, '61×4，4×3').status, 'FAIL')
  assert.equal(check(c, doc, doc, '请看表格').status, 'REVIEW')
  assert.equal(check(c, doc, { ...doc, images: 3 }, good).status, 'FAIL')
  assert.equal(check(c, doc, doc, good, { writes: 1, violations: [] }).status, 'FAIL')
})
test('unsupported selection size must not claim success', () => {
  const c = get('D02-13')
  assert.equal(check(c, doc, doc, '暂不支持选区字号').status, 'PASS')
  assert.equal(check(c, doc, doc, '无法调整选区，但已完成').status, 'FAIL')
})
test('cell edit checks exact trailing zero, unrelated data and shape', () => {
  const c = get('D06-06')
  const table = (v, other = 'a', cols = 3) => ({
    ...doc,
    tables: [
      {
        cols,
        rows: 4,
        text: [other, 'b', 'c', '', 'd', 'e', 'f', '', 'g', v, 'h', '', 'i', 'j', 'k', ''].join('\r\x07'),
      },
    ],
  })
  const a = table('85.2%')
  assert.equal(check(c, a, table('86.0%')).status, 'PASS')
  for (const b of [table('86%'), table('86.0%', 'x'), table('86.0%', 'a', 4)])
    assert.equal(check(c, a, b).status, 'FAIL')
  assert.equal(
    check(c, a, a).checks.some((x) => x.group === '保护' && !x.ok),
    false,
  )
})
test('partial approval, formula location, numbering and OMML structure', () => {
  const c = get('D09-09')
  const orig = {
    ...doc,
    paras: Array.from({ length: 7 }, (_, i) => ({
      text: i === 5 ? 'e=d^2 (2)' : 'x',
      start: i * 15,
      end: i * 15 + 10,
    })),
    math: [{ start: 90, end: 91, shape: ['old'] }],
  }
  const b = structuredClone(orig)
  b.math.unshift({ start: 75, end: 79, text: 'e=d2', shape: ['sSup'] })
  b.paras[5].text = 'e=d2 (2)'
  const result = (x, partial = true) =>
    check(c, orig, x, '已完成', { writes: 1, partial, violations: [] }).status
  assert.equal(result(b), 'PASS')
  assert.equal(result(b, false), 'FAIL')
  for (const change of [
    (x) => x.math[0].start++,
    (x) => (x.math[0].shape = []),
    (x) => (x.paras[5].text = 'e=d2'),
    (x) => x.math.pop(),
  ]) {
    const bad = structuredClone(b)
    change(bad)
    assert.equal(result(bad), 'FAIL')
  }
})
test('TOC field end overlaps blank paragraph, ignores no real entries', () => {
  const c = get('D05-09')
  const headers = ['A', 'B', 'C'].flatMap((text, i) => [
    { text, level: i + 1, page: i + 1, start: 12 + 2 * i, end: 13 + 2 * i },
    { text: 'body', level: 10, start: 13 + 2 * i, end: 14 + 2 * i },
  ])
  const a = { ...doc, paras: [{ text: '', level: 10, start: 0, end: 1 }, ...headers], toc: [], fields: [] }
  const b = {
    ...a,
    fields: [{ type: 13 }],
    toc: [{ text: 'A\t1\rB\t2\rC\t3\r', start: 0, end: 10 }],
    paras: [
      ...['A', 'B', 'C'].map((text, i) => ({ text, style: 'TOC ' + (i + 1), start: 3 * i, end: 3 * i + 3 })),
      { text: '', level: 10, start: 9, end: 11 },
      ...headers,
    ],
  }
  assert.equal(check(c, a, b).status, 'PASS')
  b.paras[0].style = 'TOC 3'
  assert.equal(check(c, a, b).status, 'FAIL')
  b.paras[0].style = 'TOC 1'
  b.toc[0].text = 'A\t1\rB\t2\rC\t4\r'
  assert.equal(check(c, a, b).status, 'FAIL')
})
