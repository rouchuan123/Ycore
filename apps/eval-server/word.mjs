import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'

// Only one in-flight command. Never replay a write after losing a receipt.
export class WordHost {
  constructor() {
    const child = (this.child = spawn(resolve('tmp/eval/WordHost.exe'), [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    }))
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (/^WORD_PID=\d+$/.test(line)) this.wordPid = Number(line.slice(9))
      else console.error(line.slice(0, 500))
    })
    const disconnected = () => {
      this.closed = true
      this.pending?.reject(Error('专用 Word 宿主已退出'))
      this.pending = null
    }
    child.once('exit', disconnected)
    child.on('error', disconnected)
    child.stdin.on('error', disconnected)
    createInterface({ input: child.stdout }).on('line', (line) => {
      const cmd = this.pending
      this.pending = null
      if (!cmd) return
      try {
        const { result, error } = JSON.parse(line)
        if (error) cmd.reject(Error(error))
        else cmd.resolve(result)
      } catch {
        cmd.reject(Error('Word 回执损坏'))
      }
    })
  }
  request(op, args = {}) {
    if (this.closed || this.pending) throw Error('Word 宿主不可用')
    return new Promise((resolve, reject) => {
      const alarm = setTimeout(() => {
        this.close()
        reject(Error('Word 未响应，操作结果未知'))
      }, 90000)
      this.pending = {
        resolve: (x) => {
          clearTimeout(alarm)
          resolve(x)
        },
        reject: (e) => {
          clearTimeout(alarm)
          reject(e)
        },
      }
      this.child.stdin.write(JSON.stringify({ op, args }) + '\n')
    })
  }
  close() {
    this.closed = true
    this.child.stdin.end()
    if (this.child.exitCode === null)
      setTimeout(() => {
        if (this.child.exitCode === null) this.child.kill()
      }, 15000).unref()
  }
}
