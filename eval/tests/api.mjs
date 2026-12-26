import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
export async function verify(config) {
  process.argv.push('--no-open')
  process.env.YCORE_EVAL_PORT = '15853'
  const { server } = await import('../../apps/eval-server/server.mjs')
  const origin = 'http://127.0.0.1:15853'
  const request = (path, body) =>
    fetch(
      origin + '/api/' + path,
      body
        ? {
            method: 'POST',
            headers: { Origin: origin, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {},
    )
  async function api(path, body) {
    const r = await request(path, body)
    const x = await r.json()
    assert.ok(r.ok, x.error)
    return x
  }
  async function until(fn) {
    for (let n = 0; n < 200; n++) {
      const [b] = await api('history')
      if (fn(b)) return b
      await wait(250)
    }
    throw Error('Test run timeout')
  }
  try {
    const info = await api('config')
    assert.equal(info.suite.cases.length, 47)
    assert.equal(info.models.length, 1)
    assert.equal(info.models[0].model, config.model)
    const p = { name: '本机模拟', models: [config], ids: ['D01-03'], repeat: 2, timeout: 60 }
    assert.equal((await request('start', { ...p, ids: ['invalid'] })).status, 400)
    assert.equal(
      (
        await fetch(origin + '/api/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', origin: 'http://example.invalid' },
          body: JSON.stringify(p),
        })
      ).status,
      400,
    )
    const { id } = await api('start', p)
    const action = (action, task) => api('action', { action, id, task })
    await action('pause')
    const paused = await until((b) => b.tasks[0].status === 'PASS' && b.status === 'PAUSED')
    assert.equal(paused.tasks[1].status, 'WAIT')
    await action('resume')
    const done = await until((b) => b.status === 'DONE')
    for (const task of done.tasks) {
      assert.equal(task.status, 'PASS')
      const t = await api('task?id=' + task.id)
      assert.equal(t.tools, 3)
      assert.equal(t.efficiency.invalid, 0)
      assert.equal(t.efficiency.rounds, 4)
      assert.equal(t.efficiency.hostCalls, 3)
      assert.deepEqual(task.efficiency,t.efficiency)
      assert.equal(t.tokens, 220)
      assert.equal(
        t.checks.every((x) => x.ok),
        true,
      )
      assert.ok(t.trace.some((x) => x.kind === 'approval'))
      for (const kind of ['before', 'after'])
        assert.ok(
          (await (await request('doc?id=' + id + '&task=' + t.id + '&kind=' + kind)).arrayBuffer())
            .byteLength > 1000,
        )
    }
    const second = await api('start', { ...p, repeat: 3 })
    const active = await until((b) => b.id === second.id && b.status === 'RUNNING')
    await api('action', { action: 'skip', id: second.id, task: active.tasks[0].id })
    await until((b) => b.tasks[0].status === 'SKIPPED')
    await api('action', { action: 'stop', id: second.id })
    const stopped = await until((b) => b.status === 'CANCELLED')
    assert.equal(stopped.tasks.at(-1).status, 'CANCELLED')
    assert.equal((await api('history')).length, 2)
    console.log('API · pause, resume, repeat, trace, documents, skip, cancellation and history OK')
    if (process.argv.includes('--preview')) await wait(150000)
  } finally {
    server.close()
  }
}
