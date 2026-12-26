// Native regression for model-defined roles, exact spans and mathematical markup.
// Build the Word host first. All writes stay in a disposable copy of D01.
import { WordHost } from '../../apps/eval-server/word.mjs'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = resolve('outputs/eval/runs')
mkdirSync(root, { recursive: true })
const path = resolve(mkdtempSync(resolve(root, 'semantic-')), 'after.docx')
const suite = JSON.parse(readFileSync('eval/cases.json', 'utf8'))
copyFileSync(resolve('eval/fixtures', suite.fixtures.find((f) => f.id === 'D01').file), path)
const host = new WordHost()
const call = (op, args = {}) => host.request(op, args)
const write = (op, args) => call(op, { ...args, requestId: randomBytes(32).toString('hex'), track: false })
try {
  const base64=readFileSync(path,'base64')
  const entry = await call('open', {
    path,
    fixture: 'D01',
    paragraph: 1,
    offset: 0,
    text: '',
    visible: false,
  })
  const hidden=await call('fixtureSamples',{base64,stylesOnly:true})
  assert.ok(!hidden.text && hidden.samples.length && hidden.samples.every(x=>x.sample.preview===null))
  const visible=await call('fixtureSamples',{base64,stylesOnly:false})
  assert.ok(visible.text && visible.samples.some(x=>x.sample.preview))
  assert.ok(Object.keys(visible.rules).every(k=>k==='page'))
  const initial = await call('blocks', { start: 1 })
  const original = initial.items[1].text
  const text = 'IV. Compute eps_theta and x0_hat. Sample z ~ N(0, I). Return x0_hat. Matrix A1 and root R1 and cases C1.'
  const target = await call('find', { start: initial.items[1].start, text: original.slice(0, 200) })
  assert.equal(target.text, original)
  assert.equal((await write('edit', { ref: target.ref, original, text, action: 'replace' })).verified, true)
  const groups = [{ role: 'body', ids: [2] }]
  const audit = (version) => call('audit', { body: { size: 16 }, assignment: { version, groups } })
  await assert.rejects(audit(initial.version), /段落已变化/)
  const page = await call('blocks', { start: 1 })
  const gaps=prefix=>call('headingGaps',{assignment:{version:page.version,groups:[{role:'heading1',ids:[2]}]},spaces:2,prefixes:{2:prefix}})
  await assert.rejects(gaps('III.'),/编号/)
  assert.equal((await gaps('IV.')).changes[0].after,text.replace('IV. ','IV.  '))
  assert.ok(!(await call('outline',{start:0})).headings.some(h=>h.start===page.items[1].start))
  const plan = await audit(page.version)
  assert.equal(plan.matched.body, 1)
  assert.equal((await write('format', { plan: plan.plan })).remaining.body, 0)
  const r = await call('read', { start: 0, count: 20000 })
  const reused=await call('read',{start:0,count:20000,knownRef:r.ref})
  assert.equal(reused.reused,true)
  assert.equal(reused.text,undefined)
  const batch=await call('subranges',{items:[{ref:r.ref,text:'eps_theta',occurrence:1},{ref:r.ref,text:'x0_hat',occurrence:2}]})
  assert.deepEqual(batch.parts.map(x=>x.text),['eps_theta','x0_hat'])
  await assert.rejects(call('subranges',{items:[{ref:r.ref,text:'x0_hat',occurrence:3}]}))
  const locate = async (text, occurrence = 1) =>
    (await call('subrange', { ref: r.ref, text, occurrence })).ref
  const section=await call('section',{first:2,last:2,start:0,version:page.version})
  assert.equal(section.text.trim(),text)
  await assert.rejects(call('section',{first:2,last:2,start:0,version:initial.version}))
  const extract=await call('extract',{assignment:{version:page.version,groups}})
  assert.equal(extract.rules.body.size,16)
  assert.equal((await call('validateTemplate',{body:{size:16}})).valid,true)
  const targets = [
    { ref: await locate('eps_theta'), expression: '\\epsilon_{\\theta}' },
    { ref: await locate('z ~ N(0, I)'), expression: 'z\\sim\\mathcal{N}(0,I)' },
    { ref: await locate('x0_hat', 2), expression: '\\hat{x}_0' },
    { ref: await locate('A1'), expression: '\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}' },
    { ref: await locate('R1'), expression: '\\sqrt[3]{\\frac{x}{y}}' },
    { ref: await locate('C1'), expression: '\\begin{cases}x&x>0\\\\0&x\\leq0\\end{cases}' },
  ]
  const bad = await call('textEquations', {
    targets: [...targets, targets[0], { ref: await locate('x0_hat'), expression: '\\unknown{a}' }],
  })
  assert.equal(bad.rejected.length, 2)
  const scan = await call('textEquations', { targets })
  assert.equal(scan.skipped, 0)
  const result = await write('convertTextEquations', { ticket: scan.ticket, indices: targets.map((_,i)=>i) })
  assert.equal(result.verified, true)
  const compose=async(action,params)=>{
    const objects=await call('objects',{kind:'equations',start:1})
    return write('compose',{action,snapshot:objects.snapshot,...params})
  }
  const objects=await call('objects',{kind:'equations',start:1})
  const replace={index:1,original:objects.list[0].expression}
  assert.equal((await compose('replaceEquation',{...replace,text:'\\badcmd{x}'})).execution_status,'not_applied')
  assert.equal((await compose('replaceEquation',{...replace,text:'\\epsilon_{\\theta}'})).verified,true)
  const current=await call('read',{start:0,count:20000,knownRef:r.ref})
  assert.ok(current.text && !current.reused)
  const point=await call('subrange',{ref:current.ref,text:'Compute',point:'after',occurrence:1})
  assert.equal((await compose('insertEquation',{ref:point.ref,text:'\\sqrt[4]{x}'})).verified,true)
  const after = await call('finish', { fixture: 'D01' })
  assert.equal(after.math.length, 7)
  assert.ok(after.math[1].shape.includes('sSub'))
  assert.ok(after.math[3].shape.includes('acc'))
  assert.ok(after.paras[1].text.startsWith('IV. Compute'))
  assert.ok(after.paras[1].text.includes(' and x0_hat. Sample '))
  assert.ok(after.paras[1].text.includes('. Return '))
  assert.ok(after.paras[1].text.endsWith('.'))
  for (const [i, p] of entry.snapshot.paras.entries()) {
    if (i === 1) continue
    assert.equal(after.paras[i].text, p.text)
    assert.deepEqual(after.paras[i].runs, p.runs)
  }
  console.log(
    'Word semantic targets OK: stale plan, role override, duplicate occurrence, guarded spans and OMML',
  )
} finally {
  try {
    await call('close')
  } finally {
    const exited = new Promise((resolve) => (host.closed ? resolve() : host.child.once('exit', resolve)))
    host.close()
    await exited
  }
}
