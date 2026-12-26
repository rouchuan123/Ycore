// One process per case. A model SDK or COM failure must not terminate the queue.
import { execute, models, safe } from './runner.mjs'
import { WordHost } from './word.mjs'
const control = {}
let host,
  task,
  timer,
  last = 0,
  stopping = false
process.on('disconnect', () => {
  if (stopping) return
  control.stop?.('CANCELLED')
  host?.close()
  setTimeout(() => process.exit(1), 2500).unref()
})
function flush() {
  clearTimeout(timer)
  timer = null
  if (!process.connected) return
  const { trace, ...state } = task
  state.status = 'RUNNING'
  process.send({ state, events: trace.slice(last), host: host.child.pid, word: host.wordPid })
  last = trace.length
}
process.on('message', async (msg) => {
  if (msg.stop) {
    control.stop?.(msg.stop)
    return
  }
  if (task) return
  task = msg.task
  host = new WordHost()
  try {
    flush()
    await execute(
      task,
      msg.batch,
      host,
      () => {
        timer ??= setTimeout(flush, 350)
      },
      control,
    )
  } catch (e) {
    task.status = 'ERROR'
    task.error = safe(e.message)
  } finally {
    clearTimeout(timer)
    host.close()
    stopping = true
    if (process.connected)
      process.send({ done: true, task }, () => {
        if (process.connected) process.disconnect()
      })
    await models.close()
  }
})
