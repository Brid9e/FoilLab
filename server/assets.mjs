import { readFileSync, existsSync, createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, unlink } from 'node:fs/promises'
import { once } from 'node:events'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const cache = join(root, '.asset-cache')
const icons = JSON.parse(readFileSync(join(root, 'server/images.json'), 'utf8'))
const origins = new Set(['community.akamai.steamstatic.com', 'cdn.steamstatic.com', 'raw.githubusercontent.com'])
const types = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json',
  '.glsl': 'text/plain',
  '.exr': 'application/octet-stream',
  '.svg': 'image/svg+xml',
}
/** Upstream downloads in progress, keyed by cache file: { chunks, subs, ready, promise, error }. */
const jobs = new Map()

async function fetchUpstream(url) {
  let r
  for (let n = 0; n < 2; n++) {
    try {
      r = await fetch(url, { signal: AbortSignal.timeout(40000), redirect: 'error' })
      if (r.ok || r.status === 404) return r
    } catch (e) {
      if (n) throw e
    }
  }
  if (!r) throw Object.assign(Error('Remote resource unavailable'), { status: 502 })
  return r
}

function headersFor(type) {
  return {
    'Content-Type': type,
    'Cache-Control': 'public, max-age=86400',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  }
}

function broadcast(job, chunk) {
  for (const sub of [...job.subs]) {
    if (sub.destroyed || sub.writableEnded) {
      job.subs.delete(sub)
      continue
    }
    sub.write(chunk)
  }
}

/**
 * Downloads one upstream asset into the cache while streaming the bytes to every waiting
 * response, instead of buffering the whole file before the first byte is sent.
 */
function startJob(url, file, type) {
  const job = { type, chunks: [], subs: new Set(), error: null }
  job.ready = fetchUpstream(url)
  job.promise = (async () => {
    const r = await job.ready
    if (!r.ok) throw Object.assign(Error('Remote resource unavailable'), { status: r.status })
    if (r.headers.get('content-type')?.includes('text/html')) throw Object.assign(Error('Invalid asset'), { status: 502 })
    await mkdir(dirname(file), { recursive: true })
    const temp = file + '.' + process.pid + '.part'
    const out = createWriteStream(temp)
    let total = 0
    try {
      if (r.body) {
        for await (const chunk of r.body) {
          const buf = Buffer.from(chunk)
          total += buf.length
          job.chunks.push(buf)
          if (!out.write(buf)) await once(out, 'drain')
          broadcast(job, buf)
        }
      }
      if (!total) throw Object.assign(Error('Invalid asset'), { status: 502 })
      await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())))
      await rename(temp, file)
    } catch (err) {
      out.destroy()
      await unlink(temp).catch(() => undefined)
      throw err
    }
  })()
    .catch((err) => {
      job.error = err
      for (const sub of [...job.subs]) {
        if (!sub.headersSent) sub.statusCode = err.status === 404 ? 404 : 502
        sub.end('Asset unavailable')
      }
      job.subs.clear()
    })
    .finally(() => {
      if (jobs.get(file) === job) jobs.delete(file)
    })
  return job
}

async function sendJob(req, res, job) {
  let r
  try {
    r = await job.ready
  } catch (err) {
    res.statusCode = err.status === 404 ? 404 : 502
    res.end('Asset unavailable')
    return
  }
  if (!r.ok) {
    res.statusCode = r.status === 404 ? 404 : 502
    res.end('Asset unavailable')
    return
  }
  if (req.method === 'HEAD') {
    await job.promise
    if (job.error) {
      res.statusCode = job.error.status === 404 ? 404 : 502
      res.end('Asset unavailable')
      return
    }
    res.writeHead(200, headersFor(job.type))
    res.end()
    return
  }
  if (job.error) {
    res.statusCode = job.error.status === 404 ? 404 : 502
    res.end('Asset unavailable')
    return
  }
  res.writeHead(200, headersFor(job.type))
  for (const chunk of job.chunks) res.write(chunk)
  if (job.error) {
    res.end()
    return
  }
  job.subs.add(res)
  res.on('close', () => job.subs.delete(res))
  await job.promise
  if (!res.writableEnded) res.end()
}

// Only predefined icons and the fixed public asset tree are served. No arbitrary URLs.
async function serve(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method)) return next()
  const path = req.url.split('?')[0]
  let rel, url
  if (path.startsWith('/assets/extracted/')) {
    try {
      rel = decodeURIComponent(path.slice(8))
    } catch {
      return next()
    }
    if (!/^extracted\/[a-z0-9_ .+@()/-]+$/i.test(rel) || rel.includes('..') || !types[extname(rel)]) return next()
    if (existsSync(join(root, 'public/assets', rel))) return next()
    url = 'https://3dassets.chainskins.net/' + rel.split('/').map(encodeURIComponent).join('/')
  } else if (path.startsWith('/source-icon/')) {
    const id = path.slice(13)
    if (!Object.hasOwn(icons, id) || !/^[-a-z0-9_]+$/i.test(id)) return next()
    for (const ext of ['.png', '.svg']) {
      if (existsSync(join(root, 'public/sources', id + ext))) {
        req.url = '/sources/' + id + ext
        return next()
      }
    }
    const icon = new URL(icons[id])
    if (!origins.has(icon.hostname) || icon.protocol !== 'https:') return next()
    if (icon.hostname === 'community.akamai.steamstatic.com')
      icon.pathname += id.startsWith('skin-') ? '/512fx384f' : '/128fx100f'
    rel =
      'icons/' + (id.startsWith('skin-') ? 'full-' : '') + id + (icon.pathname.endsWith('.svg') ? '.svg' : '.png')
    url = icon.href
  } else return next()
  const file = join(cache, rel)
  const type = types[extname(file)]
  if (existsSync(file)) {
    res.setHeader('Content-Type', type)
    res.setHeader('Cache-Control', 'public, max-age=86400')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).on('error', next).pipe(res)
    return
  }
  let job = jobs.get(file)
  if (!job) {
    job = startJob(url, file, type)
    jobs.set(file, job)
  }
  await sendJob(req, res, job)
}
export default function assets() {
  const configure = (server) => {
    server.middlewares.use(serve)
  }
  return { name: 'foillab-assets', configureServer: configure, configurePreviewServer: configure }
}
