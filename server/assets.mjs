import { readFileSync, existsSync, createReadStream } from 'node:fs'
import { mkdir, writeFile, rename } from 'node:fs/promises'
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
const jobs = new Map()
async function download(url, file) {
  let r
  for (let n = 0; n < 2; n++) {
    try {
      r = await fetch(url, { signal: AbortSignal.timeout(40000), redirect: 'error' })
      if (r.ok || r.status === 404) break
    } catch (e) {
      if (n) throw e
    }
  }
  if (!r?.ok) throw Object.assign(Error('Remote resource unavailable'), { status: r?.status })
  const data = Buffer.from(await r.arrayBuffer())
  if (!data.length || r.headers.get('content-type')?.includes('text/html')) throw Error('Invalid asset')
  await mkdir(dirname(file), { recursive: true })
  const temp = file + '.' + process.pid + '.part'
  await writeFile(temp, data)
  await rename(temp, file)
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
  try {
    if (!existsSync(file)) {
      if (!jobs.has(file))
        jobs.set(
          file,
          download(url, file).finally(() => jobs.delete(file)),
        )
      await jobs.get(file)
    }
    res.setHeader('Content-Type', types[extname(file)])
    res.setHeader('Cache-Control', 'public, max-age=86400')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).on('error', next).pipe(res)
  } catch (err) {
    res.statusCode = err.status === 404 ? 404 : 502
    res.end('Asset unavailable')
  }
}
export default function assets() {
  const configure = (server) => {
    server.middlewares.use(serve)
  }
  return { name: 'foillab-assets', configureServer: configure, configurePreviewServer: configure }
}
