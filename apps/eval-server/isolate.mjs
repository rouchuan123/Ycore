import { fork, execFile } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { secondsFor } from './recovery.mjs'
const workerFile = fileURLToPath(new URL('./worker.mjs', import.meta.url))
export function isolate(task, b, control, onUpdate, journal) {
  const c = b.cases.find((x) => x.id === task.caseId)
  task.limit = secondsFor(b.timeout, c)
  const { id, visible, access } = b
  return new Promise((resolve) => {
    const child = fork(workerFile, [], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    let settled = false,
      host,
      word,
      prev,
      measuring = false,
      grace,
      stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-1500)
    })
    const report = (kind, info = {}) =>
      journal(kind, { batch: b.id, case: task.caseId, task: task.id, pid: child.pid, ...info })
    function finish(error) {
      if (settled) return
      settled = true
      clearTimeout(limit)
      clearTimeout(grace)
      clearInterval(samples)
      if (error) {
        task.status = control.reason || 'ERROR'
        task.error = error
        report('worker-error', { error, host, word, stderr })
      }
      if (control.reason) task.status = control.reason
      task.duration = Date.now() - task.started
      resolve()
    }
    function send(message) {
      if (child.connected)
        child.send(message, (err) => {
          if (err) finish(err.message)
        })
    }
    control.stop = (reason) => {
      if (settled || control.reason) return
      control.reason = reason
      send({ stop: reason })
      report('stop', { reason })
      grace = setTimeout(() => {
        child.kill()
        finish('收尾超时，已隔离工作进程。写入状态未知，未重试。')
      }, 105000)
    }
    const limit = setTimeout(() => control.stop('TIMEOUT'), task.limit * 1000 + 5000)
    const samples = setInterval(() => {
      if (measuring || settled) return
      measuring = true
      const ids = [process.pid, child.pid, host, word].filter(Number.isSafeInteger)
      execFile(
        'pwsh.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-Process -Id ' +
            ids.join(',') +
            ' -ErrorAction SilentlyContinue | Select-Object Id,CPU,WorkingSet64 | ConvertTo-Json -Compress -AsArray',
        ],
        { windowsHide: true, timeout: 6000 },
        (err, out) => {
          measuring = false
          if (settled || !out) return
          try {
            const rows = JSON.parse(out),
              now = Date.now()
            let cpu = 0
            for (const row of rows) {
              const old = prev?.rows.find((x) => x.Id === row.Id)
              if (old) cpu += Math.max(0, row.CPU - old.CPU)
            }
            task.resources = {
              at: now,
              mb: Math.round(rows.reduce((n, p) => n + p.WorkingSet64, 0) / 1048576),
              cpu: prev ? Math.round((1000 * 100 * cpu) / (now - prev.at) / availableParallelism()) : null,
            }
            prev = { rows, at: now }
            onUpdate(false)
          } catch {}
        },
      )
    }, 4000)
    child.on('message', (msg) => {
      if (settled) return
      if (msg.done) {
        Object.assign(task, msg.task)
        finish()
        return
      }
      host = msg.host
      word = msg.word
      Object.assign(task, msg.state)
      task.trace.push(...msg.events)
      onUpdate(msg.events.length > 0)
    })
    child.once('error', (err) => finish(err.message))
    child.once('exit', (code, signal) => finish('任务进程退出 ' + (signal ?? code)))
    report('worker-start', { seconds: task.limit })
    send({ task, batch: { id, visible, access, timeout: task.limit, cases: [c] } })
  })
}
