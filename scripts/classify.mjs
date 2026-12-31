// Run with no arguments to sync both public indexes, or pass two local cache folders.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const root = fileURLToPath(new URL('../', import.meta.url))
const local = (p) => JSON.parse(readFileSync(p, 'utf8'))
const featured = local(join(root, 'scripts/featured.json'))
const remote = 'https://3dassets.chainskins.net/extracted/viewer/'
const api = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/zh-CN/'
async function read(dir, url, key) {
  const file = key + '.json'
  if (dir) return local(join(dir, file))
  const r = await fetch(url + file, { signal: AbortSignal.timeout(120000) })
  if (!r.ok) throw Error(file + ' HTTP ' + r.status)
  return r.json()
}
const [idx, econ, raw, skins, stickers, crates] = await Promise.all([
  ...['index', 'econ', 'stickers'].map((x) => read(process.argv[2], remote, x)),
  ...['skins', 'stickers', 'crates'].map((x) => read(process.argv[3], api, x)),
])
const by = (list, key) => new Map(list.map((x) => [key(x), x]))
const cratesBy = by(crates, (c) => c.id)
const skinBy = by(skins, (s) => s.weapon.weapon_id + '/' + (s.paint_index ?? 0))
const stickerBy = by(stickers, (s) => s.original?.name)
const byPaint = by(skins, (s) => s.paint_index)
const typeNames = {
  Gloves: '手套',
  Rifle: '步枪',
  'Sniper Rifle': '狙击步枪',
  Knife: '匕首',
  SMG: '冲锋枪',
  Pistol: '手枪',
  Machinegun: '机枪',
  Shotgun: '霰弹枪',
  Equipment: '装备',
  C4: '装备',
}
const effects = { Gold: 'gold', Glitter: 'glitter', Lenticular: 'lenticular', Embroidered: 'embroidered' }
const sources = new Map(),
  images = {}
const clean = (s) =>
  s
    .replace(/[“”]/g, '')
    .replace(/年\s*/g, ' ')
    .replace(/锦标赛/g, '')
    .trim()
const short = (s) =>
  clean(s)
    .replace(/\b(EMS One|ESL One|PGL|IEM|StarLadder|ELEAGUE|BLAST.tv|EMS|FACEIT)\s*/gi, '')
    .replace('完美世界 ', '')
    .replace(/\s+/g, ' ')
function addSource(c, group) {
  const { id, name } = c
  const crate = cratesBy.get(id)
  sources.set(id, { id, group, label: short(name), name, english: crate?.market_hash_name || '' })
  const url = crate?.image || c.image
  if (url) images[id] = url
  return id
}
const misc = (id, name) => addSource({ id, name }, '其他')
const prioritize = (arr, order, fn) => {
  const ranks = new Map(order.map((x, i) => [x, i]))
  return arr.sort((a, b) => (ranks.get(fn(a)) ?? 1e6) - (ranks.get(fn(b)) ?? 1e6))
}
const byGun = Map.groupBy(idx.skins, (s) => s.item)
let unpaired = 0
const guns = Object.entries(idx.items).map(([id, info]) => {
  const list = [...(byGun.get(id) ?? [])]
  if (econ.skins[info.defindex + '/0'] && !list.some((s) => s.paintIndex === 0))
    list.push({ name: 'Vanilla', kit: 'vanilla', paintIndex: 0, floatMin: 0, floatMax: 1 })
  const meta = skins.find((s) => s.weapon.weapon_id === info.defindex)
  for (const m of skins.filter(
    (s) =>
      s.weapon.weapon_id === info.defindex && s.paint_index && !list.some((a) => a.paintIndex === +s.paint_index),
  )) {
    const imageId = 'skin-' + info.defindex + '-' + m.paint_index
    if (!m.image) continue
    images[imageId] = m.image
    list.push({
      name: m.pattern?.name || m.name,
      kit: m.pattern?.id || imageId,
      paintIndex: +m.paint_index,
      floatMin: m.min_float ?? 0,
      floatMax: m.max_float ?? 1,
      previewOnly: true,
      imageId,
    })
  }
  const entries = list.map((s) => {
    const { name, kit, floatMin, floatMax, paintIndex } = s,
      key = info.defindex + '/' + paintIndex
    const m = skinBy.get(key),
      icon = econ.skins[key]
    if (!m && paintIndex !== 0) unpaired++
    const phase = m?.phase ? ' · ' + m.phase : ''
    const cn =
      paintIndex === 0
        ? '原版'
        : (m?.pattern?.name ?? byPaint.get(String(paintIndex))?.pattern?.name ?? name) + phase
    const cases = m?.crates.filter((c) => cratesBy.get(c.id)?.type === 'Case') ?? []
    const sourceIds = cases.length
      ? cases.map((c) => addSource(c, '武器箱'))
      : (m?.collections?.map((c) => addSource(c, '收藏品')) ?? [])
    for (const terminal of m?.crates.filter((c) => c.name.includes('终端机')) ?? [])
      sourceIds.push(addSource(terminal, '终端机'))
    if (!sourceIds.length)
      sourceIds.push(paintIndex === 0 ? misc('vanilla', '原版') : misc('unknown', '其他或未标注'))
    assert(icon || info.type === 'C4' || s.previewOnly, key)
    return {
      name,
      kit,
      cn,
      floatMin,
      floatMax,
      paintIndex,
      rarity: s.rarity ?? 'default',
      image: s.imageId ?? icon?.image ?? '../others/weapon_c4.png',
      sourceIds,
      previewOnly: s.previewOnly,
    }
  })
  const names = new Map()
  for (const s of entries) names.set(s.cn, (names.get(s.cn) || 0) + 1)
  for (const s of entries) if (names.get(s.cn) > 1) s.cn += ' #' + s.paintIndex
  const order = featured.guns.find((g) => g.id === id)?.skins ?? []
  return {
    id,
    name: info.displayName,
    cn: meta?.weapon.name ?? info.displayName,
    type: typeNames[info.type],
    canSticker: !['Knife', 'Gloves', 'C4'].includes(info.type),
    skins: prioritize(entries, order, (s) => s.paintIndex),
  }
})
prioritize(
  guns,
  featured.guns.map((g) => g.id),
  (g) => g.id,
)
const favorites = by(featured.arts, (a) => a.id)
const arts = raw.stickers.map(([id, name, , effect, index]) => {
  const m = stickerBy.get(id)
  const event = m?.tournament
  // RMR qualifiers are not a Major. Keep their capsules available separately.
  const major =
    event && event.id !== 17 ? short(event.name) : id.startsWith('dhw2014_') ? '2014 DreamHack 冬季' : ''
  const cn =
    favorites.get(id)?.cn ||
    m?.name
      .split('|')[1]
      ?.replace(/[（(][^()（）]*[）)]/g, '')
      .trim() ||
    name.split('|')[0].trim()
  const kind = effects[m?.effect] ?? effect
  const sourceIds =
    m?.crates.map((c) =>
      addSource(c, event ? '赛事胶囊' : c.name.includes('收藏品') ? '印花收藏品' : '印花胶囊'),
    ) ?? []
  if (!sourceIds.length) for (const c of m?.collections ?? []) sourceIds.push(addSource(c, '印花收藏品'))
  if (!sourceIds.length) sourceIds.push(misc('other', '其他或未标注'))
  return { id, name, cn, kind, major, sourceIds, image: econ.stickers[index].image }
})
prioritize(
  arts,
  featured.arts.map((a) => a.id),
  (a) => a.id,
)
const all = guns.flatMap((g) => g.skins)
assert.equal(new Set(guns.flatMap((g) => g.skins.map((s) => g.id + '/' + s.paintIndex))).size, all.length)
assert(all.every((s) => s.sourceIds.every((id) => sources.has(id)) && s.floatMax >= s.floatMin))
assert(arts.every((s) => s.sourceIds.every((id) => sources.has(id))))
for (const g of guns) assert(g.skins.every((s) => !s.previewOnly) || !g.skins[0].previewOnly)
assert(guns.every((g) => g.skins.length && g.type))
assert.equal(new Set(arts.map((a) => a.id)).size, raw.stickers.length)
assert.equal(
  all.filter((s) => !s.previewOnly && s.paintIndex !== 0).length,
  idx.skins.filter((s) => s.paintIndex !== 0).length,
)
assert(all.every((s) => s.cn && s.image && s.sourceIds.length))
assert(arts.every((s) => s.cn && s.image && s.sourceIds.length))
const catalog = { guns, arts, sources: [...sources.values()] }
writeFileSync(join(root, 'public/catalog.json'), JSON.stringify(catalog))
writeFileSync(join(root, 'server/images.json'), JSON.stringify(images))
console.log({
  models: guns.length,
  finishes: all.length,
  painted: all.filter((s) => s.paintIndex && !s.previewOnly).length,
  imageOnly: all.filter((s) => s.previewOnly).length,
  arts: arts.length,
  major: new Set(arts.map((a) => a.major).filter(Boolean)).size,
  unpaired,
  withoutStickerMeta: arts.filter((a) => !stickerBy.has(a.id)).length,
  groups: Object.fromEntries(
    Object.entries(Object.groupBy(catalog.sources, (c) => c.group)).map(([k, v]) => [k, v.length]),
  ),
})
