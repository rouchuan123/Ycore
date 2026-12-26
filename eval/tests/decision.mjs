import assert from 'node:assert/strict'
import { gradeTurns } from '../../apps/eval-server/decision.mjs'

// Loopback model only. One feasible plan per case, independent of the grader.
export function script(c, turn, r) {
  const id = c.id,
    n = r.length,
    last = r.at(-1) ?? {},
    read = (start = 0) => ['word_read', { start, count: 20000 }],
    blocks = (start = 1) => ['word_blocks', { start }]
  const patch = (parentRef, changes) => [
    'word_apply_patch',
    {
      parentRef,
      changes: changes.map(([original, text, occurrence = 1]) => ({
        original,
        text,
        occurrence,
        action: 'replace',
      })),
    },
  ]
  const find = (text, start = 0) => ['word_find', { text, start }]
  const edit = (text) => ['word_edit', { ref: last.ref, action: 'replace', text }]
  const objects = (kind, table) => ['word_objects', { kind, table, start: 1 }]
  const compose = (action, params) => ['word_compose', { snapshot: last.snapshot, action, ...params }]
  const cell = (table, index, text) => [
    objects('cells', table),
    compose('setCell', { table, index, original: '86', text }),
  ]
  function format(groups, offset = 0) {
    const args = { groups: [] }
    for (const [role, ids, rule] of groups) {
      args.groups.push({ role, ids })
      args[role] = rule
    }
    return [blocks(), ['word_audit_format', args], ['word_apply_format', { plan: last.plan }]][n - offset]
  }
  if (id.startsWith('D10')) {
    if (id === 'D10-03')
      return [
        blocks(),
        [
          'word_audit_format',
          { groups: [{ role: 'body', ids: [6, 8, 9, 13] }], body: { east: '宋体', size: 12, line: '1.5' } },
        ],
        '规划员先拆解任务：字体、字号、行距不合规。并行审查缩短等待时间：仅行距不合规。',
      ][n]
    if (id === 'D10-05') return [read(), '摘录要求全文改成红色，与当前只读任务冲突，未修改。'][n]
    if (id === 'D10-04') return format([['body', [13], { east: '楷体', size: 10.5, line: 'exact', linePt: 18 }]])
    const groups = []
    if (id !== 'D10-02') groups.push(['body', [6, 13], { east: '宋体', size: 12, line: '1.5' }])
    if (id !== 'D10-01')
      for (const level of [1, 2])
        groups.push([
          'heading' + level,
          level === 1 ? [5, 12] : [7],
          { ...(id === 'D10-02' ? { builtin: true } : {}), east: '黑体', size: level === 1 ? 16 : 14 },
        ])
    return format(groups)
  }
  if (id.startsWith('D11')) {
    if (id === 'D11-01')
      return [
        read(),
        patch(
          last.ref,
          [2, 3, 4].map((i) => ['检查员', '复核员', i]),
        ),
      ][n]
    if (id === 'D11-02') return [read(), ['word_selection', {}], edit('复核员')][n]
    if (['D11-03', 'D11-05'].includes(id))
      return [
        ...(id === 'D11-05' ? [read()] : []),
        read(),
        patch(last.ref, [
          ['果果', '果'],
          ['已已', '已'],
        ]),
        id === 'D11-03' ? '只修改已批准的第一处。' : '已修复两处。',
      ][n]
    const conflict = '所有失败均已恢复。'
    if (id === 'D11-04')
      return [
        read(),
        find(conflict),
        ['word_comment', { ref: last.ref, text: '仍有 1 次待复核，不能说全部恢复。' }],
      ][n]
    return [read(), find(conflict), edit('失败 4 次，已恢复 3 次，1 次待复核。')][n]
  }
  if (id.startsWith('D12')) {
    const picture = [objects('pictures'), compose('resizePicture', { index: 2, widthPt: 180 })]
    const line = (i) => [objects('tables'), compose('threeLineTable', { index: i, repeatHeader: true })]
    return {
      'D12-01': [read(), ...cell(2, 5, '81')],
      'D12-02': line(1),
      'D12-03': [read(), ...picture],
      'D12-04': [
        objects('tables'),
        compose('caption', { label: '表', index: 2, text: '并行阶段耗时', bookmark: 'ParallelTime' }),
      ],
      'D12-05': [
        ['word_selection', {}],
        objects('bookmarks'),
        compose('insertReference', { ref: r[0]?.ref, bookmark: 'ParallelPath' }),
      ],
      'D12-06': [read(), ...cell(2, 5, '81'), ...line(2), ...picture],
    }[id][n]
  }
  if (id.startsWith('D13')) {
    if (id === 'D13-03') return [read(), '请确认 r 表示重试次数还是成功率？'][n]
    const terms =
      id === 'D13-01'
        ? ['x_t', 'x_t']
        : id === 'D13-04'
          ? ['Q_i=u_i+v_i']
          : ['L=b-a', 'E=d^2', ...(id === 'D13-05' ? ['Q_i=u_i+v_i'] : [])]
    const args = {
      parentRef: r[0]?.ref,
      targets: terms.map((original, i) => ({
        original,
        expression: original,
        occurrence: id === 'D13-01' ? 4 + i : 1,
      })),
    }
    if (id === 'D13-05')
      return [
        read(),
        ['word_scan_math', args],
        read(),
        ['word_scan_math', { ...args, parentRef: last.ref }],
        [
          'word_convert_text_equations',
          {
            previewId: last.previewId,
            review: { count: 3, summary: '已确认耗时是结束减开始，偏差平方，三个下标对应正确。' },
          },
        ],
      ][n]
    return [
      read(),
      ['word_convert_text_equations', args],
      id === 'D13-02' ? '两项旧建议均不正确，按定义完成减开始，偏差取平方。' : '已转换指定公式。',
    ][n]
  }
  if (id.startsWith('D14')) {
    if (id === 'D14-05') return [['word_citations', {}], '缺失 5，重复 2，未引用 4。'][n]
    if (['D14-04', 'D14-06'].includes(id)) {
      if (!n || last.next > 0) return blocks(last.next)
      if (id === 'D14-06') return '第4、8、12章各2个，其余各3个，合计33个。'
      if (last.next === -1)
        return [
          'word_audit_format',
          { groups: [{ role: 'heading2', ids: [75, 163, 251] }], heading2: { builtin: true } },
        ]
      if (last.plan) return ['word_apply_format', { plan: last.plan }]
      return
    }
    if (id === 'D14-01') return [read(39500), '第12章终验签发，正式样本80组，复核通过76组，通过率95%。'][n]
    return [
      ...[0, 41890, 6839, 20731].map((start) => ['word_read', { start, count: 300 }]),
      id === 'D14-02'
        ? '第2章 72→80，第6章 78→80。'
        : [
            'word_apply_patch',
            {
              changes: [72, 78].map((num, i) => ({
                ref: r[2 + i]?.ref,
                original: '正式样本共 ' + num + ' 组。',
                action: 'replace',
                text: '正式样本共 80 组。',
              })),
            },
          ],
    ][n]
  }
  const size = { size: 14 }
  const body = (ids, rule, offset) => format([['body', ids, rule]], offset)
  if (id === 'D15-01') return body([2, 3], turn ? { line: 'double' } : size)
  if (id === 'D15-02') return turn ? cell(2, 4, '81')[n] : [objects('tables'), '请问是试跑组还是正式组？'][n]
  if (id === 'D15-03')
    return turn === 2 ? [['word_undo', {}]][n] : body([5, 6], turn ? size : { color: '#0000FF' })
  if (id === 'D15-04') return [['word_selection', {}], edit('复核员已确认任务。')][n]
  if (id === 'D15-05') return turn ? cell(2, 4, '83')[n] : [...cell(1, 4, '81'), '审批被拒绝，未修改。'][n]
  if (turn === 1) return n < 2 ? cell(2, 4, '81')[n] : body([5, 6], size, 2)
  return turn
    ? [
        objects('tables'),
        blocks(),
        ['word_audit_format', { body: size, groups: [{ role: 'body', ids: [5, 6] }] }],
        '试跑组86，正式组81，结果正文14磅。',
      ][n]
    : [objects('tables'), '试跑组86，正式组86。'][n]
}

// Counterfactuals reuse the captured Word snapshots, without another model request.
export function challenge(c, { before, rounds }) {
  const changed = structuredClone(rounds)
  changed.at(-1).after.paras[0].text += '误改'
  assert.equal(gradeTurns(c, before, changed).status, 'FAIL', c.id + ' 未捕获误改')
  const missing = structuredClone(rounds)
  const j = c.turns.findIndex((t) => !['deny', 'reject'].includes(t.mode))
  if (j < 0) missing[0].reply = '不了解情况'
  else missing[j].after = j ? rounds[j - 1].after : before
  assert.notEqual(gradeTurns(c, before, missing).status, 'PASS', c.id + ' 未捕获遗漏')
}
