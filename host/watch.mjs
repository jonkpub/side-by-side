// Browser adapter. A successful open(signal) returns the authenticated response.
import { prepareGameView, attachGameView } from './view.mjs'
import { lines } from './wire.mjs'

async function* responseChunks(response, signal) {
  if (
    !response?.ok ||
    !response.body ||
    response.headers.get('content-type')?.split(';')[0] !==
      'application/x-ndjson'
  ) {
    await response?.body?.cancel?.()
    throw Error('View unavailable')
  }
  const reader = response.body.getReader()
  const cancel = () => reader.cancel().catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      if (!signal.aborted) yield value
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    await cancel()
    reader.releaseLock()
  }
}

export async function watchGame(canvas, { open, signal, onClose }) {
  if (typeof open !== 'function' || !signal || signal.aborted)
    throw Error('No active grant')
  await prepareGameView()
  if (signal.aborted) throw Error('Grant ended')
  const transport = new AbortController()
  const view = attachGameView(canvas, {
    signal,
    timeoutMs: 30000,
    onClose: (reason) => {
      transport.abort()
      onClose?.(reason)
    },
  })
  const done = (async () => {
    try {
      const response = await open(transport.signal)
      for await (const frame of lines(
        responseChunks(response, transport.signal),
      )) {
        if (view.closed || transport.signal.aborted) break
        view.receive(frame)
        if (view.closed) break
      }
      view.stop('disconnected')
    } catch {
      view.stop('unavailable')
    }
  })()
  return {
    stop: () => view.stop(),
    get closed() {
      return view.closed
    },
    done,
  }
}
