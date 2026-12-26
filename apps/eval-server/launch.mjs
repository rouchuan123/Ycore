// Run outside the terminal, with the service's stdout and stderr on disk.
import { spawn } from 'node:child_process'
import { mkdirSync, openSync, closeSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
const port = Number(process.env.YCORE_EVAL_PORT || 5174)
const url = 'http://127.0.0.1:' + port
const root = resolve(process.env.YCORE_EVAL_OUTPUT || 'outputs/eval')
async function healthy() {
  try {
    const res = await fetch(url + '/api/health', { redirect: 'error', signal: AbortSignal.timeout(1000) })
    return (await res.json()).app === 'YCore Eval'
  } catch {
    return false
  }
}
if (process.argv.includes('--stop')) {
  if (await healthy()) {
    const res = await fetch(url + '/api/shutdown', {
      method: 'POST',
      redirect: 'error',
      headers: { Origin: url, 'content-type': 'application/json' },
      body: '{}',
    })
    if (!res.ok) throw Error((await res.json()).error)
    for (let i = 0; i < 30 && (await healthy()); i++) await wait(200)
    if (await healthy()) throw Error('服务未退出')
  }
  console.log('评测服务已停止')
} else {
  if (!(await healthy())) {
    mkdirSync(root, { recursive: true })
    const file = openSync(resolve(root, 'console.log'), 'a')
    const child = spawn(process.execPath, ['apps/eval-server/server.mjs', '--no-open'], {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', file, file],
    })
    closeSync(file)
    child.unref()
    for (let i = 0; i < 60 && child.exitCode === null; i++) {
      await wait(250)
      if (await healthy()) break
    }
    if (!(await healthy())) throw Error('启动失败，详见 ' + root + '/console.log')
  }
  console.log('YCore Eval ' + url + ' · 停止服务请运行 npm run eval:stop')
  if (!process.argv.includes('--no-open'))
    spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' }).unref()
}
