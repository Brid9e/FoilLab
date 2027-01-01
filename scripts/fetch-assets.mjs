#!/usr/bin/env node
/**
 * Fetches the game assets referenced by public/catalog.json from the ChainSkins
 * asset service (https://3dassets.chainskins.net/) into public/assets, so the
 * static site (GitHub Pages) does not need server/assets.mjs at runtime.
 *
 * Downloads are cached in .asset-cache (the same cache the dev server uses) and
 * copied into public/assets for Vite to publish. Already-present files are kept.
 *
 * Usage:
 *   node scripts/fetch-assets.mjs [--scope all|models,skins,previews,stickers]
 *                                 [--out public/assets] [--cache .asset-cache]
 *                                 [--concurrency 16] [--only <gunId>] [--dry-run]
 */
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const UPSTREAM = 'https://3dassets.chainskins.net/'
const VIEWER = 'extracted/viewer/'
const GAME = 'extracted/game/'

const argv = process.argv.slice(2)
function option(name, fallback) {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const dryRun = argv.includes('--dry-run')
const onlyGuns = new Set(option('--only', process.env.ASSET_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean))
const outDir = resolve(root, option('--out', 'public/assets'))
const cacheDir = resolve(root, option('--cache', '.asset-cache'))
const concurrency = Math.max(1, +(option('--concurrency', process.env.ASSET_CONCURRENCY || 16)))
const scopes = new Set(option('--scope', process.env.ASSET_SCOPE || 'all').split(',').map((s) => s.trim()).filter(Boolean))
const want = (name) => scopes.has('all') || scopes.has(name)

function gameRel(path) {
  if (!path || typeof path !== 'string') return null
  let s = path.trim().replace(/\\/g, '/')
  if (!s || s.startsWith('data:') || s.startsWith('http')) return null
  if (/\.vtex$/i.test(s)) s = s.replace(/\.vtex$/i, '.png')
  if (s.startsWith('extracted/')) return s
  return GAME + s.replace(/^\/+/, '')
}
const viewerRel = (p) => VIEWER + p.replace(/^\/+/, '')

const catalog = JSON.parse(await readFile(join(root, 'public/catalog.json'), 'utf8'))
const onlyGun = onlyGuns.size > 0
const guns = onlyGun ? catalog.guns.filter((g) => onlyGuns.has(g.id)) : catalog.guns
if (onlyGun && !guns.length) throw Error('Unknown gun: ' + [...onlyGuns].join(', '))

const needed = new Set()
const add = (rel) => {
  if (rel) needed.add(rel.replace(/^\/+/, ''))
}
const addTexture = (rel) => add(gameRel(rel))
const addViewer = (rel) => add(viewerRel(rel))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function mapLimit(list, limit, fn) {
  let i = 0
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) await fn(list[i++])
  })
  await Promise.all(workers)
}

function upstreamUrl(rel) {
  return UPSTREAM + rel.split('/').map(encodeURIComponent).join('/')
}

async function saveCache(rel, buf) {
  const file = join(cacheDir, rel)
  await mkdir(dirname(file), { recursive: true })
  const temp = file + '.' + process.pid + '.part'
  await writeFile(temp, buf)
  await rename(temp, file)
}

async function fetchUpstream(rel, tries = 3) {
  const url = upstreamUrl(rel)
  for (let n = 0; n < tries; n++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000), redirect: 'error' })
      if (r.status === 404) return null
      if (!r.ok) throw Error(`HTTP ${r.status}`)
      const buf = Buffer.from(await r.arrayBuffer())
      if (!buf.length) return null
      return buf
    } catch (err) {
      if (n === tries - 1) throw err
      await sleep(500 * (n + 1))
    }
  }
}

/** Reads a JSON file from public, then the cache, then upstream (caching it). */
async function loadJson(rel) {
  for (const base of [outDir, cacheDir]) {
    const file = join(base, rel)
    if (existsSync(file)) {
      try {
        return JSON.parse(await readFile(file, 'utf8'))
      } catch {
        /* fetch a fresh copy below */
      }
    }
  }
  const buf = await fetchUpstream(rel)
  if (!buf) return null
  await saveCache(rel, buf)
  return JSON.parse(buf.toString('utf8'))
}

// ---------------------------------------------------------------------------
// Collect every asset the catalog can ask for.
// ---------------------------------------------------------------------------

const metadata = [
  'index.json',
  'texture_channels.json',
  'texture_average.json',
  'stickers.json',
  'charms.json',
  'shaders/customweapon.json',
  'shaders/customglove.json',
]
for (const rel of metadata) addViewer(rel)

for (const table of ['customweapon.json', 'customglove.json']) {
  const rel = viewerRel('shaders/' + table)
  const json = await loadJson(rel)
  const prefix = table === 'customweapon.json' ? 'cw_' : 'cg_'
  for (const id of Object.keys(json?.combos ?? {})) addViewer(`shaders/${prefix}${id}.frag.glsl`)
}

const localStickers = existsSync(join(root, 'public/assets/extracted/viewer/stickers.json'))
  ? JSON.parse(await readFile(join(root, 'public/assets/extracted/viewer/stickers.json'), 'utf8'))
  : null
if (localStickers?.scratches) addTexture(localStickers.scratches)

if (want('models')) {
  await mapLimit(guns, concurrency, async (gun) => {
    const rel = viewerRel(`items/${gun.id}.json`)
    add(rel)
    const item = await loadJson(rel)
    if (!item) {
      console.warn('missing item definition:', gun.id)
      return
    }
    if (item.glb) add(gameRel(item.glb))
    for (const calls of Object.values(item.meshes ?? {})) {
      for (const call of calls ?? []) {
        for (const key of ['color', 'normal', 'rough', 'ao', 'aniso', 'stickerMask', 'stickerScratches']) {
          if (call[key]) addTexture(call[key])
        }
        for (const key of ['ao', 'color', 'masks', 'rough', 'pos', 'surface']) {
          if (call.composite?.[key]) addTexture(call.composite[key])
        }
      }
    }
  })
}

if (want('skins')) {
  const kits = [...new Set(guns.flatMap((g) => g.skins.map((s) => s.kit)))]
  await mapLimit(kits, concurrency, async (kitName) => {
    const rel = viewerRel(`kits/${kitName}.json`)
    add(rel)
    const kit = await loadJson(rel)
    if (!kit) {
      console.warn('missing kit definition:', kitName)
      return
    }
    const addMap = (map) => {
      for (const v of Object.values(map ?? {})) if (typeof v === 'string') addTexture(v)
    }
    addMap(kit.textures)
    for (const layers of Object.values(kit.passes ?? {})) for (const layer of layers ?? []) addMap(layer.textures)
    for (const layer of kit.materialLayers ?? []) addMap(layer.textures)
  })
}

if (want('previews')) {
  for (const gun of guns) for (const skin of gun.skins) if (skin.image) addViewer('econ/' + skin.image)
  if (!onlyGun) for (const art of catalog.arts) if (art.image) addViewer('econ/' + art.image)
}

if (want('stickers') && !onlyGun) {
  await mapLimit(catalog.arts, concurrency, async (art) => {
    const rel = viewerRel(`stickers/${art.id}.json`)
    add(rel)
    const def = await loadJson(rel)
    if (!def) {
      console.warn('missing sticker definition:', art.id)
      return
    }
    for (const key of ['color', 'normalRough', 'sfx', 'spectrum', 'glitterNormal']) {
      if (def[key]) addTexture(def[key])
    }
  })
}

console.log(`Scopes: ${[...scopes].join(', ')}${onlyGun ? ` (only ${[...onlyGuns].join(', ')})` : ''}`)
console.log(`Assets to check: ${needed.size}`)

// ---------------------------------------------------------------------------
// Place each asset in public/assets, downloading via the cache when missing.
// ---------------------------------------------------------------------------

const stats = { present: 0, cached: 0, downloaded: 0, bytes: 0, missing: [] }
let done = 0

async function exists(file) {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function headSize(rel) {
  try {
    const r = await fetch(upstreamUrl(rel), { method: 'HEAD', signal: AbortSignal.timeout(30000) })
    return r.ok ? +(r.headers.get('content-length') || 0) : null
  } catch {
    return null
  }
}

async function place(rel) {
  // The app requests textures as .webp first and falls back to .png.
  const candidates = /\.png$/i.test(rel) ? [rel.replace(/\.png$/i, '.webp'), rel] : [rel]
  for (const candidate of candidates) {
    const outFile = join(outDir, candidate)
    if (await exists(outFile)) {
      stats.present++
      done++
      return
    }
    const cacheFile = join(cacheDir, candidate)
    if (await exists(cacheFile)) {
      if (dryRun) {
        stats.cached++
        stats.bytes += (await stat(cacheFile)).size
        done++
        return
      }
      await mkdir(dirname(outFile), { recursive: true })
      await copyFile(cacheFile, outFile)
      stats.cached++
      stats.bytes += (await stat(outFile)).size
      done++
      return
    }
    if (dryRun) {
      const size = await headSize(candidate)
      if (size !== null) {
        stats.downloaded++
        stats.bytes += size
        done++
        return
      }
      continue
    }
    let buf
    try {
      buf = await fetchUpstream(candidate)
    } catch (err) {
      console.warn(`\nretry later ${candidate}: ${err.message}`)
      buf = undefined
    }
    if (buf === null) continue // 404: try the png fallback or report missing
    if (buf === undefined) {
      stats.missing.push(candidate)
      done++
      return
    }
    await saveCache(candidate, buf)
    await mkdir(dirname(outFile), { recursive: true })
    await copyFile(cacheFile, outFile)
    stats.downloaded++
    stats.bytes += buf.length
    done++
    return
  }
  stats.missing.push(rel)
  done++
}

const queue = [...needed]
let lastLog = 0
async function worker() {
  while (queue.length) {
    const rel = queue.shift()
    await place(rel)
    const now = Date.now()
    if (now - lastLog > 3000) {
      lastLog = now
      console.log(`  ${done}/${needed.size} (${(stats.bytes / 1024 / 1024).toFixed(1)} MB)`)
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, worker))

console.log(
  `${dryRun ? 'Dry run: ' : 'Done: '}${stats.present} present, ${stats.cached} cached, ${stats.downloaded} ${dryRun ? 'to download' : 'downloaded'}, ` +
    `${(stats.bytes / 1024 / 1024).toFixed(1)} MB ${dryRun ? 'total size' : 'processed'}`,
)
if (stats.missing.length) {
  console.warn(`Missing upstream (${stats.missing.length}):`)
  for (const rel of stats.missing.slice(0, 40)) console.warn('  ' + rel)
  if (stats.missing.length > 40) console.warn(`  ... and ${stats.missing.length - 40} more`)
}
