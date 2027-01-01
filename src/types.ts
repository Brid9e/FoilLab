import { ASSET_BASE as base } from './lib/config'
import sourceIcons from './lib/data/source-icons.json'

import type { StickerOptions } from './lib/viewer/viewer-options'
export type Skin = {
  previewOnly?: boolean
  name: string
  kit: string
  cn: string
  floatMin: number
  floatMax: number
  paintIndex: number
  rarity: string
  image: string
  sourceIds: string[]
}
export type Gun = { id: string; name: string; cn: string; type: string; canSticker: boolean; skins: Skin[] }
export type Art = {
  id: string
  name: string
  cn: string
  kind: string
  major: string
  sourceIds: string[]
  image: string
}
export type Source = { id: string; group: string; name: string; label: string; english: string }
const res = await fetch(import.meta.env.BASE_URL + 'catalog.json')
if (!res.ok) throw Error('饰品目录载入失败')
export const { guns, arts, sources }: { guns: Gun[]; arts: Art[]; sources: Source[] } = await res.json()
const byId = new Map(arts.map((a) => [a.id, a]))
export type Sticker = StickerOptions
export type Design = { gun: number; skin: number; seed: number; wear: number; stickers: Sticker[] }
export { base }
export function sourceIcon(id: string) {
  const entry = (sourceIcons as Record<string, string>)[id]
  if (!entry) return ''
  return entry.startsWith('sources/') ? import.meta.env.BASE_URL + entry : entry
}
export const preview = (entry: { image: string; previewOnly?: boolean }) =>
  entry.previewOnly ? sourceIcon(entry.image) : base + 'extracted/viewer/econ/' + entry.image
export const artFor = (id: string) => byId.get(id)
export const iconFor = (id: string) => {
  const art = artFor(id)
  return art ? preview(art) : id
}
export const wearName = (x: number) =>
  x < 0.07 ? '崭新出厂' : x < 0.15 ? '略有磨损' : x < 0.38 ? '久经沙场' : x < 0.45 ? '破损不堪' : '战痕累累'
export function sticker(id: string, slot: number): Sticker {
  return { id, slot, rotation: 0, wear: 0, scale: 1, offset: [0, 0] }
}
export const initial: Design = {
  gun: 0,
  skin: 0,
  seed: 1,
  wear: 0.035,
  stickers: [sticker(arts[1].id, 0), sticker(arts[0].id, 1), sticker(arts[2].id, 2)],
}
