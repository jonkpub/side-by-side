import { PassThrough } from 'node:stream'
import { createGameViews } from './host/gateway.mjs'
import { MAX_LINE } from './host/wire.mjs'

export function gameSource(streams, emit) {
  const channels = new Map()
  const lookup = (id) => [...streams.values()].find((d) => d.id === id)
  function openSource({ owner, id, game, signal }) {
    if (game !== 'window' || signal.aborted) throw Error('Unavailable')
    const pipe = new PassThrough({ highWaterMark: MAX_LINE })
    channels.set(id, pipe)
    signal.addEventListener(
      'abort',
      () => {
        channels.delete(id)
        pipe.destroy()
      },
      { once: true },
    )
    emit(lookup(owner).res, 'viewReady', { id })
    return pipe
  }
  const views = createGameViews({ lookup, emit, openSource })
  return {
    ...views,
    upload(d, id, frame) {
      const pipe = channels.get(id)
      if (
        !pipe ||
        !views.canPublish(d, id) ||
        pipe.destroyed ||
        pipe.readableLength ||
        pipe.writableLength
      )
        return false
      if (
        typeof frame !== 'string' ||
        frame.length > MAX_LINE ||
        frame.includes('\n') ||
        frame.includes('\r')
      )
        return false
      pipe.write(Buffer.from(frame + '\n'))
      return true
    },
  }
}
