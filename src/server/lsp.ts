import { spawn } from 'node:child_process'

export interface LanguageServer {
  request<T>(method: string, params: unknown): Promise<T>
  notify(method: string, params: unknown): void
  stop(): void
}

interface Options {
  cwd: string
  answer(method: string, params: unknown): unknown // requests from the server
  log(message: string): void
}

/** A language server over stdio: JSON-RPC messages framed by Content-Length headers. */
export function startServer(command: string, args: string[], { cwd, answer, log }: Options): LanguageServer {
  const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  let nextId = 0
  let buffer = Buffer.alloc(0)

  const send = (message: object) => {
    const text = JSON.stringify({ jsonrpc: '2.0', ...message })
    child.stdin.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`)
  }
  const fail = (error: Error) => {
    for (const call of pending.values()) call.reject(error)
    pending.clear()
  }
  child.on('error', fail)
  child.on('exit', () => fail(new Error(`${command} exited`)))
  child.stdin.on('error', fail)
  child.stdout.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const end = buffer.indexOf('\r\n\r\n')
      if (end < 0) return
      const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())?.[1])
      if (buffer.length < end + 4 + length) return
      const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
      buffer = buffer.subarray(end + 4 + length)
      if (message.id !== undefined && message.method) send({ id: message.id, result: answer(message.method, message.params) ?? null })
      else if (message.id !== undefined) {
        const call = pending.get(message.id)
        pending.delete(message.id)
        if (message.error) call?.reject(new Error(message.error.message))
        else call?.resolve(message.result)
      } else if (message.method === 'window/logMessage') log(message.params.message)
    }
  })

  return {
    request: <T>(method: string, params: unknown) =>
      new Promise<T>((resolve, reject) => {
        const id = ++nextId
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
        send({ id, method, params })
      }),
    notify: (method, params) => send({ method, params }),
    stop: () => child.kill(),
  }
}
