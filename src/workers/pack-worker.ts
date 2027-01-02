// Unpacks a gzipped tar asset package off the main thread.
type Scope = {
  onmessage: ((event: MessageEvent<{ id: number; buffer: ArrayBuffer }>) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
}
const scope = self as unknown as Scope

function octal(header: Uint8Array, start: number, length: number): number {
  const text = new TextDecoder().decode(header.subarray(start, start + length)).replace(/[\0 ]+$/, '').trim()
  return text ? parseInt(text, 8) : 0
}

function parseTar(data: Uint8Array): [string, Uint8Array][] {
  const decoder = new TextDecoder()
  const entries: [string, Uint8Array][] = []
  let offset = 0
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512)
    let empty = true
    for (let i = 0; i < 512; i++) {
      if (header[i]) {
        empty = false
        break
      }
    }
    if (empty) break
    const rawName = decoder.decode(header.subarray(0, 100)).replace(/\0.*$/, '')
    const rawPrefix = decoder.decode(header.subarray(345, 500)).replace(/\0.*$/, '')
    const name = rawPrefix ? rawPrefix + '/' + rawName : rawName
    const size = octal(header, 124, 12)
    const type = header[156]
    const dataStart = offset + 512
    if ((type === 0 || type === 48) && size > 0 && dataStart + size <= data.length) {
      // Copy out of the decompressed buffer so each file can be transferred independently.
      entries.push([name, data.slice(dataStart, dataStart + size)])
    }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  return entries
}

scope.onmessage = async (event) => {
  const { id, buffer } = event.data
  try {
    if (typeof DecompressionStream === 'undefined') throw Error('DecompressionStream unsupported')
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
    const raw = new Uint8Array(await new Response(stream).arrayBuffer())
    const entries = parseTar(raw)
    const transfer: Transferable[] = []
    for (const [, bytes] of entries) transfer.push(bytes.buffer)
    scope.postMessage({ id, ok: true, entries }, transfer)
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
