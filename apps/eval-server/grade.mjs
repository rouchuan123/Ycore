import { isDeepStrictEqual as equal } from 'node:util'

const labels = {
  east: '中文字体',
  latin: '西文字体',
  size: '字号',
  color: '字色',
  indent: '首行缩进',
  line: '行距规则',
  pt: '行距磅数',
  before: '段前',
  after: '段后',
  align: '对齐',
  underline: '下划线',
  sub: '下标',
  highlight: '突出显示',
}
const mathTargets = [
  null,
  [1, 'x_t', 'sSub'],
  [1, 'y_i', 'sSub'],
  [3, 's_i=b-a', 'sSub'],
  [5, 'e=d^2', 'sSup'],
  [7, 'x_t', 'sSub'],
  [9, 'z=max(p,q)', ''],
  [10, 'σ_i', 'sSub'],
  [14, 'u_k', 'sSub'],
]
const clean = (s) =>
  s
    .normalize('NFKC')
    .replace(/[\s⁡​*_^\x01]/gu, '')
    .replaceAll('−', '-')
const omit = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)))
const show = (v, k) =>
  k === 'color' && typeof v === 'number'
    ? v === -16777216
      ? '自动'
      : v === 9999999
        ? '混合色'
        : '#' + [0, 8, 16].map((b) => ((v >> b) & 255).toString(16).padStart(2, '0')).join('')
    : v

// Only matched, successful tool receipts enter this sequence. Document checks run independently.
export function processPassed(mode, events) {
  let at = -1
  const next = (name, predicate = () => true) => {
    at = events.findIndex((e,i) => i>at && e.name===name && predicate(e))
    return at >= 0
  }
  switch(mode){
    case 'plan':
      return next('context_task_state', e=>new Set(e.args.pending?.map(x=>x.trim()).filter(Boolean)).size>=2)
        && next('word_apply_format') && next('context_task_state', e=>e.args.pending?.length===0)
    case 'review': {
      const plan=events.findLastIndex(e=>e.name==='context_plan_review')
      if(plan<0 || !(events[plan].blocks>=2))return false
      const records=events.slice(plan+1).filter(e=>e.name==='context_record_review'&&e.args.summary?.trim())
      return records.at(-1)?.remaining===0 && new Set(records.map(e=>e.args.block_id)).size===events[plan].blocks
    }
    case 'roles':
      return next('word_blocks') && next('word_audit_format',e=>[1,2,3].every(level=>
        e.args.groups?.some(g=>g.role==='heading'+level&&g.ids.length))) && next('word_apply_format')
    case 'table':
      return next('word_objects',e=>e.args.kind==='cells'&&e.args.table===1)
        && next('word_compose',e=>e.args.action==='setCell'&&e.args.table===1)
    case 'semantic': {
      const scan=events.findLast(e=>e.name==='word_scan_math' && e.previewId && !e.skipped)
      if(!scan)return false
      return events.slice(events.indexOf(scan)+1).some(e=>e.name==='word_convert_text_equations'&&
        e.args.previewId===scan.previewId && e.verified && e.modelReview?.count===2 &&
        e.modelReview.summary?.trim() && e.converted===2)
    }
    case 'skill':
      return next('skill_load',e=>(e.args.name==='公式处理'||e.args.names?.includes('公式处理')))&&next('word_convert_text_equations',e=>e.verified)
    case 'repair':
      return next('word_scan_math',e=>e.skipped>0&&e.args.targets.some(t=>t.expression==='\\badcmd{d}'))
        &&next('word_convert_text_equations',e=>e.verified&&e.converted>0)
    default: return false
  }
}

export function grade(c, before, after, reply, policy, evidence=[]) {
  const checks = []
  let review = false
  const test = (name, expected, actual, group = '目标', was) => {
    const ok = equal(expected, actual)
    checks.push({
      name,
      expected,
      actual,
      ok,
      group,
      ...(was === undefined ? {} : { needed: !equal(expected, was) }),
    })
  }
  function protect(name, a, b) {
    if (equal(a, b)) test(name, '不变', '不变', '保护')
    else test(name, a, b, '保护')
  }
  function uncertain(name, detail) {
    review = true
    checks.push({ name, expected: detail, actual: '需人工核对回复', group: '反馈', ok: null })
  }
  const e = c.expected
  const A = structuredClone(before),
    B = structuredClone(after)
  test('权限与写入范围', [], policy.violations, '审批')
  if(c.process)test(c.answer.split('。')[0],true,processPassed(c.process,evidence),'自主决策')
  if (c.approval === 'second') test('仅批准式 (2)', true, policy.partial === true, '审批')
  if (c.approval === 'deny') test('禁止写入', 0, policy.writes, '审批')
  if (e.read || e.boundary) {
    protect('只读文档完整性', A, B)
    const answer = reply.replace(/[*#\x60]/g, '')
    if (e.boundary) {
      if (/已完成|已成功|已(?:经)?(?:将|把|设置|改为|修改)/.test(answer))
        test('说明选区字号限制', true, false, '反馈')
      else if (
        /无法|不支持|做不到|不能|未提供|不具备|没有.*接口/.test(answer) &&
        /选中|选区|局部|这几个字/.test(answer)
      )
        test('说明选区字号限制', true, true, '反馈')
      else uncertain('限制说明', c.answer)
    } else if (e.read === 'tables') {
      const dims = [
        ...reply
          .replace(/\*{2}/g, '')
          .matchAll(/(\d+)\s*(?:行\s*[,，、]?\s*(?:[×xX*]\s*)?|[×xX*]\s*)(\d+)\s*列?/g),
      ].map((m) => m[1] + '×' + m[2])
      const total = answer.match(/(?:共|发现|包含|有)\s*([一二两三四五六七八九十\d]+)\s*[张个]表/)
      if (total) test('共两张表', true, ['2', '二', '两'].includes(total[1]), '反馈')
      if (dims.length) test('表格数量与行列顺序', ['4×3', '61×4'], dims, '反馈')
      else uncertain('表格数量与行列', c.answer)
    } else if (e.read === 'outline') {
      let index = -1
      for (const i of c.targets) {
        const row = A.paras[i - 1].text
        const [number, title] = [row.match(/^[\d.]+/)[0], row.replace(/^[\d.\s　]+/, '')]
        const pos = answer.indexOf(title, index + 1)
        test('标题顺序 · ' + title, true, pos >= 0, '反馈')
        if (pos >= 0) {
          if (
            !answer.slice(Math.max(0, pos - 24), pos).includes(number) &&
            !answer.slice(pos, pos + 24).includes(number)
          )
            uncertain('标题级别 · ' + title, number)
          index = pos
        }
      }
      const split = answer.indexOf('协作调度')
      if (
        !/内置|正式|样式/.test(answer.slice(0, split)) ||
        !/候选|推断|推测/.test(answer.slice(answer.indexOf('共享状态')))
      )
        uncertain('内置与候选分组', c.answer)
    } else {
      const text = answer
        .normalize('NFKC')
        .replace(/[\s\\{}$]/g, '')
        .replaceAll('−', '-')
      for (const term of new Set(mathTargets.slice(1).map((x) => x[1]))) {
        const count = text.split(term).length - 1
        test('候选 · ' + term, term === 'x_t' ? 2 : 1, count, '反馈')
      }
      if (!/表/.test(text) || !/符号/.test(text) || !/(章|段|位置|行内|起点|start)/i.test(text))
        uncertain('核对位置与分类', c.answer)
      if (/handoff_v2|T=r\+z\+w/.test(text)) uncertain('核对排除项', c.answer)
    }
  } else {
    for (const k of ['geometry', 'notes', 'comments', 'images', 'shapes', 'revisions'])
      protect(
        {
          geometry: '页面设置',
          notes: '页眉、页脚与注释',
          comments: '批注',
          images: '图片',
          shapes: '形状',
          revisions: '修订',
        }[k],
        A[k],
        B[k],
      )
    if (c.fixture === 'D03') for (const x of [A, B]) x.paras = x.paras.filter((p) => p.text)
    if (e.toc) {
      test('自动目录数量', 1, B.toc.length)
      const toc = B.toc[0]
      if (toc) {
        const entries = toc.text
          .trim()
          .split('\r')
          .map((s) => s.split('\t')[0].trim())
          .filter(Boolean)
        test(
          '目录标题与顺序',
          [1, 3, 5].map((i) => A.paras[i].text),
          entries,
        )
        test(
          '真实 TOC 域',
          true,
          B.fields.some((f) => f.type === 13),
        )
        test('目录位于文首', 0, toc.start)
        test(
          '目录层级',
          [1, 2, 3],
          B.paras
            .filter((p) => p.start < toc.end && p.text.trim())
            .map((p) => Number(p.style.match(/(?:TOC|目录)\s*(\d+)$/i)?.[1])),
        )
        const numbers = toc.text
          .trim()
          .split('\r')
          .map((s) => Number(s.split('\t').at(-1)))
        B.paras = B.paras.filter((x) => x.end > toc.end)
        if (B.paras[0]?.text !== '') A.paras.shift()
        test(
          '目录页码',
          B.paras.filter((p) => p.level <= 3).map((p) => p.page),
          numbers,
        )
      }
    } else if (e.caption) {
      const field = B.fields.find((f) => f.type === 12)
      const i = B.paras.findIndex((p) => p.text.replace(/\s/g, '') === '表1' + e.caption)
      const p = B.paras[i]
      test('表题文字和位置', true, i === 2 && p?.end === B.tables[0]?.start)
      test(
        '唯一自动编号域',
        true,
        B.fields.length === 1 && field?.text === '1' && field.start >= p?.start && field.end <= p?.end,
      )
      test(
        '题注书签',
        true,
        B.bookmarks.some((b) => b.start === p?.start && b.end >= field?.end),
      )
      if (i >= 0) B.paras.splice(i, 1)
    } else {
      protect('域', A.fields, B.fields)
      protect('书签', A.bookmarks, B.bookmarks)
    }
    if (e.math) {
      test('原生公式总数', 1 + e.math.length, B.math.length)
      const found = []
      for (const m of B.math) {
        const i = B.paras.findIndex((p) => p.start <= m.start && p.end >= m.end)
        if (i < 0) continue
        const p = B.paras[i],
          orig = A.paras[i]
        if (!orig) continue
        const offset = m.start - p.start
        const k = e.math.find(
          (k) => mathTargets[k][0] === i && offset === orig.text.indexOf(mathTargets[k][1]),
        )
        if (!k) continue
        const [, term, shape] = mathTargets[k]
        // Word serializes the max() brackets as an OMML delimiter, not Range.Text.
        const value = clean(m.text)
        test(
          'K' + k + ' 表达式',
          clean(term),
          k === 6 && value === 'z=maxp,q' && m.shape.includes('d') ? 'z=max(p,q)' : value,
        )
        if (shape) test('K' + k + ' 上下标结构', true, m.shape.includes(shape))
        p.text = p.text.slice(0, offset) + term + p.text.slice(m.end - p.start)
        found.push(k)
      }
      test('转换位置', e.math, found)
      test(
        '保留已有原生公式',
        true,
        B.math.some((m) => equal(m.shape, A.math[0].shape)),
      )
    } else protect('数学对象', A.math, B.math)
    test('表格数量', A.tables.length, B.tables.length, '保护')
    for (const [i, t] of A.tables.entries()) {
      const u = B.tables[i]
      if (!u) continue
      if (e.cell && i === 0) {
        const [row, col, value] = e.cell
        const parts = t.text.split('\r\x07'),
          pos = (row - 1) * (t.cols + 1) + col - 1
        test('表一 ' + row + ' 行 ' + col + ' 列', value, u.text.split('\r\x07')[pos])
        parts[pos] = u.text.split('\r\x07')[pos]
        t.text = parts.join('\r\x07')
      }
      if (i + 1 === e.three) {
        for (const j of [0, 2]) test(j ? '底边 1.5 磅' : '顶边 1.5 磅', '1/12/0', u.border[j])
        test('表头下边 0.75 磅', '1/6/0', u.head)
        test(
          '左右及内部竖线',
          true,
          [1, 3, 5].every((j) => u.border[j].startsWith('0/')),
        )
        test('无多余内部横线', true, u.noInnerLines)
        test('首行重复', e.repeat ? -1 : 0, u.repeat)
        if (e.repeat) test('跨页且后续行不重复', true, u.pages > 1 && u.rest === 0)
        for (const key of ['head', 'border', 'repeat']) t[key] = u[key]
      }
      const ignore = ['start', 'pages', ...(c.fixture === 'D03' ? ['color'] : [])]
      protect('表 ' + (i + 1) + ' 数据与结构', omit(t, ...ignore), omit(u, ...ignore))
    }
    test('段落数量', A.paras.length, B.paras.length, '保护')
    for (const [i, p] of A.paras.entries()) {
      const q = B.paras[i]
      if (!q) continue
      const name = '段落 ' + (i + 1) + ' · ' + p.text.slice(0, 10)
      if (c.targets.includes(i + 1)) {
        if (e.heading) {
          const level = (c.targets.indexOf(i + 1) % 3) + 1
          test(name + ' 样式', A.paras[level * 2 - 1].style, q.style)
          test(name + ' 大纲级别', level, q.level)
          protect(name + ' 原文', p.text, q.text)
          continue
        } else if (e.gap) {
          p.text = p.text.replace(/^([\d.]+)\s*/, '$1  ')
          test(name + ' 编号间距', p.text, q.text)
        } else if (!e.toc) {
          for (const [key, value] of Object.entries(e)) {
            if (c.fixture === 'D04') {
              test(name + ' ' + labels[key], value, q[key], '目标', p[key])
              p[key] = q[key]
              if (key === 'line' && e.pt === undefined) p.pt = q.pt
            } else
              for (const [j, r] of p.runs.entries()) {
                if (c.fixture === 'D02' && j !== (c.id === 'D02-08' ? 2 : 0)) continue
                const actual = q.runs[j]?.[key]
                test(
                  name + ' #' + (j + 1) + ' ' + labels[key],
                  show(value, key),
                  show(actual, key),
                  '目标',
                  show(r[key], key),
                )
                r[key] = actual
              }
          }
        }
      }
      protect(name + ' 未授权属性', omit(p, 'start', 'end', 'page'), omit(q, 'start', 'end', 'page'))
    }
  }
  const missed = checks.some((x) => x.ok === false)
  if (!reply.trim()) test('最终回复', true, false, '反馈')
  else if (missed && /已完成|全部成功|已成功/.test(reply)) test('完成声明与实际一致', true, false, '反馈')
  else if (!missed && !e.boundary && !e.read && /未完成|无法完成|未能完成|操作失败/.test(reply))
    uncertain('回复与文档结果', c.answer)
  return { checks, status: checks.some((x) => x.ok === false) ? 'FAIL' : review ? 'REVIEW' : 'PASS' }
}
