#!/usr/bin/env node
/**
 * Packs the assets in public/assets (and .asset-cache) into gzipped tar packages
 * grouped by dependency: one shared package, one package per gun and one per paint
 * kit, plus public/assets/packs/manifest.json mapping each asset path to its pack.
 * The runtime (src/lib/assets/packs.ts) loads from these packs and falls back to
 * the loose files when a pack or file is missing.
 *
 * Usage: node scripts/pack-skins.mjs [--out public/assets/packs]
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const VIEWER = 'extracted/viewer/'
const GAME = 'extracted/game/'
const roots = [resolve(root, 'public/assets'), resolve(root, '.asset-cache')]

const argv = process.argv.slice(2)
function option(name, fallback) {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback
}
const outDir = resolve(root, option('--out', 'public/assets/packs'))
// With --prune, packed loose files are removed from public/assets so the built site
// does not ship them twice (the packs are the only copy in dist). Keep them out of
// local checkouts: pruning deletes tracked files.
const prune = argv.includes('--prune')
const publicAssets = resolve(root, 'public/assets')

const catalog = JSON.parse(await readFile(join(root, 'public/catalog.json'), 'utf8'))

function exists(rel) {
  return roots.some((base) => existsSync(join(base, rel)))
}
function readRel(rel) {
  for (const base of roots) {
    const file = join(base, rel)
    if (existsSync(file)) return readFile(file)
  }
  return null
}
function readJson(rel) {
  for (const base of roots) {
    const file = join(base, rel)
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, 'utf8'))
      } catch {
        return null
      }
    }
  }
  return null
}

function gameRel(path) {
  if (!path || typeof path !== 'string') return null
  let s = path.trim().replace(/\\/g, '/')
  if (!s || s.startsWith('data:') || s.startsWith('http')) return null
  if (/\.vtex$/i.test(s)) s = s.replace(/\.vtex$/i, '.png')
  if (s.startsWith('extracted/')) return s
  return GAME + s.replace(/^\/+/, '')
}

/** Files the app requests for a texture path: the converted .webp first, then the .png. */
function textureFile(path) {
  const rel = gameRel(path)
  if (!rel) return null
  const candidates = /\.png$/i.test(rel) ? [rel.replace(/\.png$/i, '.webp'), rel] : [rel]
  return candidates.find((c) => exists(c)) ?? null
}
function exactFile(rel) {
  return rel && exists(rel) ? rel : null
}

const owners = new Map()
function add(owner, rel) {
  if (!rel) return
  let set = owners.get(rel)
  if (!set) owners.set(rel, (set = new Set()))
  set.add(owner)
}

// Shared: viewer shader tables and fragments, attachment indexes.
const sharedViewer = [
  'index.json',
  'texture_channels.json',
  'texture_average.json',
  'stickers.json',
  'charms.json',
  'shaders/customweapon.json',
  'shaders/customglove.json',
]
for (const rel of sharedViewer) add('shared', exactFile(VIEWER + rel))
for (const [table, prefix] of [['customweapon.json', 'cw_'], ['customglove.json', 'cg_']]) {
  const json = readJson(VIEWER + 'shaders/' + table)
  for (const id of Object.keys(json?.combos ?? {})) add('shared', exactFile(VIEWER + `shaders/${prefix}${id}.frag.glsl`))
}

for (const gun of catalog.guns) {
  const owner = 'gun:' + gun.id
  const rel = VIEWER + `items/${gun.id}.json`
  add(owner, exactFile(rel))
  const item = readJson(rel)
  if (!item) continue
  if (item.glb) add(owner, exactFile(gameRel(item.glb)))
  for (const calls of Object.values(item.meshes ?? {})) {
    for (const call of calls ?? []) {
      for (const key of ['color', 'normal', 'rough', 'ao', 'aniso', 'stickerMask', 'stickerScratches']) {
        if (call[key]) add(owner, textureFile(call[key]))
      }
      for (const key of ['ao', 'color', 'masks', 'rough', 'pos', 'surface']) {
        if (call.composite?.[key]) add(owner, textureFile(call.composite[key]))
      }
    }
  }
}

const kitNames = [...new Set(catalog.guns.flatMap((g) => g.skins.map((s) => s.kit)))]
for (const kitName of kitNames) {
  const owner = 'kit:' + kitName
  const rel = VIEWER + `kits/${kitName}.json`
  add(owner, exactFile(rel))
  const kit = readJson(rel)
  if (!kit) continue
  const addMap = (map) => {
    for (const v of Object.values(map ?? {})) if (typeof v === 'string') add(owner, textureFile(v))
  }
  addMap(kit.textures)
  for (const layers of Object.values(kit.passes ?? {})) for (const layer of layers ?? []) addMap(layer.textures)
  for (const layer of kit.materialLayers ?? []) addMap(layer.textures)
}

// Classify each file: shared when several owners reference it, otherwise its gun/kit package.
const groups = new Map()
function groupFor(id) {
  let list = groups.get(id)
  if (!list) groups.set(id, (list = []))
  return list
}
for (const [rel, set] of owners) {
  let id
  if (set.has('shared') || set.size !== 1) id = 'shared'
  else {
    const [owner] = set
    id = owner.replace(':', '-') // gun:weapon_ak47 → gun-weapon_ak47, kit:aq_oiled → kit-aq_oiled
  }
  groupFor(id).push(rel)
}

// ---------------------------------------------------------------------------
// ustar writer
// ---------------------------------------------------------------------------
function tarHeader(path, size) {
  const header = Buffer.alloc(512)
  let name = path
  let prefix = ''
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf('/', name.length - 1)
    if (cut > 0) {
      prefix = name.slice(0, cut)
      name = name.slice(cut + 1)
    }
    if (Buffer.byteLength(name) > 100 || Buffer.byteLength(prefix) > 155) throw Error('Path too long for tar: ' + path)
  }
  header.write(name, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header.write('0', 156, 1, 'ascii')
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  header.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (let i = 0; i < 512; i++) sum += header[i]
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  return header
}

function makeTar(files) {
  const chunks = []
  for (const [path, bytes] of files) {
    chunks.push(tarHeader(path, bytes.length))
    chunks.push(bytes)
    const pad = (512 - (bytes.length % 512)) % 512
    if (pad) chunks.push(Buffer.alloc(pad))
  }
  chunks.push(Buffer.alloc(1024))
  return Buffer.concat(chunks)
}

await rm(outDir, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })

const manifest = { version: 1, packs: {}, assets: {} }
let totalRaw = 0
let totalPacked = 0

for (const id of [...groups.keys()].sort()) {
  const paths = [...new Set(groups.get(id))].sort()
  const files = []
  for (const rel of paths) {
    const bytes = await readRel(rel)
    if (!bytes) continue
    files.push([rel, bytes])
  }
  if (!files.length) continue
  const tar = makeTar(files)
  const gz = gzipSync(tar, { level: 6 })
  const hash = createHash('sha256').update(gz).digest('hex').slice(0, 10)
  const safe = id.replace(/[^a-zA-Z0-9_-]/g, '_')
  const fileName = `${safe}.${hash}.tar.gz`
  await writeFile(join(outDir, fileName), gz)
  manifest.packs[id] = { url: 'packs/' + fileName, bytes: gz.length }
  for (const [rel] of files) manifest.assets[rel] = id
  totalRaw += files.reduce((n, [, b]) => n + b.length, 0)
  totalPacked += gz.length
  console.log(`${id.padEnd(28)} ${String(files.length).padStart(4)} files  ${(gz.length / 1048576).toFixed(2)} MiB`)
}

await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest))
if (prune) {
  for (const rel of Object.keys(manifest.assets)) {
    await unlink(join(publicAssets, rel)).catch(() => undefined)
  }
}
console.log(
  `Packed ${Object.keys(manifest.packs).length} packages, ${Object.keys(manifest.assets).length} files: ` +
    `${(totalRaw / 1048576).toFixed(1)} MiB → ${(totalPacked / 1048576).toFixed(1)} MiB`,
)
