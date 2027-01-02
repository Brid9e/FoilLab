/**
 * Skin asset packs: assets shipped as gzipped tar packages (see docs/skin-gzip.md) are
 * fetched and unpacked in a worker, then served through the normal fetch API. Anything
 * not covered by the manifest falls back to the loose file URL, so a missing or broken
 * pack never blocks loading.
 */
type PackManifest = {
  version: number
  packs: Record<string, { url: string; bytes?: number }>
  assets: Record<string, string>
}

type Pack = { id: string; entries: Map<string, Uint8Array>; bytes: number }
type Inflight = { controller: AbortController; promise: Promise<Pack>; waiters: number }

const assetBase = import.meta.env.BASE_URL + 'assets/'
const proxyBase = ((import.meta.env.VITE_ASSET_PROXY as string | undefined) || '').replace(/\/+$/, '')
const MAX_CACHE_BYTES = 256 * 1024 * 1024

let manifestPromise: Promise<PackManifest | null> | null = null
const packs = new Map<string, Pack>()
const cacheBytes = { total: 0 }
const inflight = new Map<string, Inflight>()
const failed = new Set<string>()

export function abortError() {
  return new DOMException('The operation was aborted.', 'AbortError')
}
export function isAbortError(err: unknown) {
  return err instanceof DOMException ? err.name === 'AbortError' : (err as { name?: string } | null)?.name === 'AbortError'
}
export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError()
}

export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    promise.catch(() => undefined)
    return Promise.reject(abortError())
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup()
      reject(abortError())
    }
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (err) => {
        cleanup()
        reject(err)
      },
    )
  })
}

function getManifest(): Promise<PackManifest | null> {
  manifestPromise ??= fetch(assetBase + 'packs/manifest.json')
    .then((r) => (r.ok ? (r.json() as Promise<PackManifest>) : null))
    .catch(() => null)
  return manifestPromise
}

/** Maps a URL built from the asset base back to its relative asset path. */
export function assetPath(url: string): string | null {
  if (url.startsWith(assetBase)) return url.slice(assetBase.length).replace(/[?#].*$/, '')
  const marker = '/assets/'
  const i = url.indexOf(marker)
  if (i >= 0) return url.slice(i + marker.length).replace(/[?#].*$/, '')
  if (url.startsWith('assets/')) return url.slice(7).replace(/[?#].*$/, '')
  return null
}

/** URL of a relative asset path on the configured CORS proxy, or null when none is configured. */
export function proxyUrlFor(rel: string): string | null {
  if (!proxyBase || !rel.startsWith('extracted/')) return null
  return proxyBase + '/' + rel.split('/').map(encodeURIComponent).join('/')
}

/** Retries preview <img> tags that 404 locally through the asset proxy. */
export function installAssetFallbacks() {
  if (!proxyBase || typeof window === 'undefined') return
  window.addEventListener(
    'error',
    (event) => {
      const target = event.target
      if (!(target instanceof HTMLImageElement)) return
      if (target.dataset.proxyFallback) return
      const rel = assetPath(target.src)
      if (!rel) return
      const url = proxyUrlFor(rel)
      if (!url) return
      target.dataset.proxyFallback = '1'
      target.src = url
    },
    true,
  )
}

async function fetchLoose(url: string, init: RequestInit | undefined, rel: string | null): Promise<Response> {
  const method = init?.method
  if (method && method !== 'GET' && method !== 'HEAD') return fetch(url, init)
  let local: Response | null = null
  try {
    local = await fetch(url, init)
    if (local.ok || local.status === 206) return local
  } catch (err) {
    if (isAbortError(err) || init?.signal?.aborted) throw err
    if (!proxyUrlFor(rel || '') || rel === null) throw err
  }
  const proxied = rel ? proxyUrlFor(rel) : null
  if (!proxied) return local ?? fetch(url, init)
  const res = await fetch(proxied, init)
  if (res.ok || res.status === 206 || !local) return res
  return local
}

function contentType(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  switch (ext) {
    case 'json': return 'application/json'
    case 'glsl': return 'text/plain'
    case 'webp': return 'image/webp'
    case 'png': return 'image/png'
    case 'jpg': case 'jpeg': return 'image/jpeg'
    case 'svg': return 'image/svg+xml'
    case 'glb': return 'model/gltf-binary'
    default: return 'application/octet-stream'
  }
}

let worker: Worker | null = null
let unpackId = 0
const unpacking = new Map<number, { resolve: (entries: [string, Uint8Array][]) => void; reject: (err: Error) => void }>()

function unpack(buffer: ArrayBuffer): Promise<[string, Uint8Array][]> {
  if (typeof Worker === 'undefined' || typeof DecompressionStream === 'undefined') {
    return Promise.reject(Error('Pack unpacking unsupported'))
  }
  if (!worker) {
    worker = new Worker(new URL('../../workers/pack-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; entries?: [string, Uint8Array][]; error?: string }>) => {
      const job = unpacking.get(event.data.id)
      if (!job) return
      unpacking.delete(event.data.id)
      if (event.data.ok && event.data.entries) job.resolve(event.data.entries)
      else job.reject(Error(event.data.error || 'Pack unpack failed'))
    }
    worker.onerror = () => {
      for (const job of unpacking.values()) job.reject(Error('Pack worker failed'))
      unpacking.clear()
      worker?.terminate()
      worker = null
    }
  }
  return new Promise((resolve, reject) => {
    const id = ++unpackId
    unpacking.set(id, { resolve, reject })
    worker!.postMessage({ id, buffer }, [buffer])
  })
}

async function fetchPack(id: string, manifest: PackManifest, signal: AbortSignal): Promise<Pack> {
  const meta = manifest.packs[id]
  if (!meta) throw Error('Unknown pack ' + id)
  const res = await fetch(assetBase + meta.url, { signal })
  if (!res.ok) throw Error(`Pack ${id}: HTTP ${res.status}`)
  const buffer = await res.arrayBuffer()
  throwIfAborted(signal)
  const entries = new Map(await abortable(unpack(buffer), signal))
  let bytes = 0
  for (const value of entries.values()) bytes += value.byteLength
  return { id, entries, bytes }
}

function rememberPack(pack: Pack) {
  if (pack.bytes > MAX_CACHE_BYTES / 2) return
  packs.set(pack.id, pack)
  cacheBytes.total += pack.bytes
  // Evict least recently used packs (Map keeps insertion order).
  while (cacheBytes.total > MAX_CACHE_BYTES && packs.size > 1) {
    const oldest = packs.keys().next().value as string
    const entry = packs.get(oldest)!
    packs.delete(oldest)
    cacheBytes.total -= entry.bytes
  }
}

function loadPack(id: string, manifest: PackManifest, signal?: AbortSignal): Promise<Pack> {
  const cached = packs.get(id)
  if (cached) {
    packs.delete(id)
    packs.set(id, cached)
    return Promise.resolve(cached)
  }
  if (failed.has(id)) return Promise.reject(Error('Pack failed ' + id))
  let entry = inflight.get(id)
  if (!entry) {
    const controller = new AbortController()
    const promise = fetchPack(id, manifest, controller.signal)
    entry = { controller, promise, waiters: 0 }
    inflight.set(id, entry)
    const current = entry
    promise.then(
      (pack) => {
        if (inflight.get(id) === current) inflight.delete(id)
        rememberPack(pack)
      },
      (err) => {
        if (inflight.get(id) === current) inflight.delete(id)
        if (!isAbortError(err)) failed.add(id)
      },
    )
  }
  const current = entry
  current.waiters++
  return new Promise<Pack>((resolve, reject) => {
    let settled = false
    const finish = (fn: (value: Pack | Error) => void, value: Pack | Error) => {
      if (settled) return
      settled = true
      current.waiters--
      signal?.removeEventListener('abort', onAbort)
      fn(value)
    }
    const onAbort = () => {
      finish(reject as (value: Pack | Error) => void, abortError())
      if (current.waiters === 0 && inflight.get(id) === current) {
        inflight.delete(id)
        current.controller.abort()
      }
    }
    if (signal?.aborted) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    current.promise.then(
      (pack) => finish(resolve as (value: Pack | Error) => void, pack),
      (err) => finish(reject as (value: Pack | Error) => void, err),
    )
  })
}

async function readPacked(rel: string, signal?: AbortSignal): Promise<Uint8Array | null> {
  const manifest = await abortable(getManifest(), signal)
  if (!manifest || manifest.version !== 1) return null
  const id = manifest.assets[rel]
  if (!id) return null
  try {
    const pack = await loadPack(id, manifest, signal)
    return pack.entries.get(rel) ?? null
  } catch (err) {
    if (isAbortError(err)) throw err
    return null
  }
}

/**
 * Drop-in replacement for `fetch` on asset URLs. Packed assets are served from their
 * tar.gz package; anything else (or a failed/unavailable pack) uses the original URL.
 */
export async function assetFetch(url: string, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? undefined
  throwIfAborted(signal)
  const rel = assetPath(url)
  if (rel && (init?.method === undefined || init.method === 'GET')) {
    try {
      const bytes = await readPacked(rel, signal)
      if (bytes) {
        throwIfAborted(signal)
        return new Response(bytes as unknown as BodyInit, {
          status: 200,
          headers: { 'Content-Type': contentType(rel) },
        })
      }
    } catch (err) {
      if (isAbortError(err)) throw err
    }
  }
  return fetchLoose(url, init, rel)
}
