// Keep each message bounded before allocating a UTF-8 string or passing it to Wasm.
// The family pilot uses a stricter cap than the generic Linux protocol.
export const MAX_JPEG = 512 * 1024
export const MAX_LINE = 4 * Math.ceil(MAX_JPEG / 3) + 256

export async function* lines(source) {
  const scratch = new Uint8Array(MAX_LINE)
  let used = 0
  for await (const chunk of source) {
    if (!(chunk instanceof Uint8Array)) throw Error('Expected stream bytes')
    let offset = 0
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset)
      const part = chunk.subarray(offset, end < 0 ? chunk.length : end)
      if (part.length + used > MAX_LINE) throw Error('Frame too large')
      scratch.set(part, used)
      used += part.length
      if (end < 0) break
      if (!used) throw Error('Empty frame')
      yield scratch.slice(0, used)
      used = 0
      offset = end + 1
    }
  }
  if (used) throw Error('Incomplete frame')
}
