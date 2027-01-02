import * as THREE from 'three'
import { STICKER_MOVE_RANGE } from '@/lib/config'
import { MARKUP, loadAttachments, loadStickerDef, type CharmDef, type WeaponMarkup } from '@/lib/data/attachments'
import type { Item } from '@/lib/data/items'
import { loadStickerSources, packStickers, type StickerDef, type StickerSources, type StickerTextures } from '@/lib/materials/sticker'
import { WeaponFinish } from '@/lib/materials/weapon'
import type { LoadSink, ModelLoader } from '@/lib/viewer/model-loader'
import type { CharmOptions, StickerOptions } from '@/lib/viewer/viewer-options'

/** The weapon the attachments go on: the viewer's item and its model (its own space: inches, Z up). */
export interface AttachmentTarget {
  item: Item | null
  weaponRoot: THREE.Object3D | null
}

/**
 * The weapon's stickers and charm, kept across loads and applied to whatever weapon `target` gives; also the
 * sticker and charm looks the viewer shows on their own.
 */
export class WeaponAttachments {
  private stickers: StickerOptions[] = []
  private stickerToken = 0
  /** Each sticker's material and source textures (kept for the viewer's lifetime). */
  private stickerLooks = new Map<string, Promise<{ def: StickerDef; sources: StickerSources }>>()
  /** The weapon's stickers' packed textures (rebuilt when the set of stickers changes). */
  private stickerSet: { key: string; textures: StickerTextures } | null = null
  private texCache = new Map<string, Promise<THREE.Texture>>()
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly loader: ModelLoader,
    private readonly assetBase: string,
    private readonly sink: LoadSink,
    private readonly target: () => AttachmentTarget,
  ) {}
  async setStickers(list: StickerOptions[]): Promise<void> {
    this.stickers = list
    await this.applyStickers()
  }
  charmObject():THREE.Object3D|null{return null}
  moveCharm(_point:THREE.Vector3):[number,number]|null{return null}
  dispose(): void {
    this.stickerToken++
    this.stickerSet?.textures.dispose()
  }

  /** The materials stickers are drawn by (the weapon's paint), to tell a sticker's surface from the rest. */
  stickerMaterials(): Set<THREE.Material> {
    return new Set(this.sink.finishes.filter((f): f is WeaponFinish => f instanceof WeaponFinish).map((f) => f.material))
  }

  /** Each sticker's placement in the sticker UVs, as the shader applies it (center, scale, turn in radians). */
  private stickerFrames(): { center: THREE.Vector2; scale: number; angle: number; slotOffset: [number, number] }[] {
    const slots = this.markup()?.stickerSlots ?? []
    if (!slots.length) return []
    return this.stickers.map((o) => {
      const slot = slots[Math.max(0, Math.min(o.slot, slots.length - 1))]
      return {
        center: new THREE.Vector2(0.5 + slot.offset[0] + o.offset[0], 0.5 + slot.offset[1] + o.offset[1]),
        scale: slot.scale / Math.max(0.05, o.scale ?? 1),
        angle: (slot.rotation + o.rotation / 360) * Math.PI * 2,
        slotOffset: slot.offset,
      }
    })
  }

  /**
   * The sticker covering a point of the sticker UVs (the top one), or -1.
   * @param uv the point (a hit's `uvSticker`)
   */
  stickerAt(uv: THREE.Vector2): number {
    const frames = this.stickerFrames()
    for (let i = frames.length - 1; i >= 0; i--) {
      const { center, scale, angle } = frames[i]
      const sx = (uv.x - center.x) * scale, sy = (uv.y - center.y) * scale
      const c = Math.cos(angle), s = Math.sin(angle)
      const kx = sx * c - sy * s + 0.5, ky = sx * s + sy * c + 0.5
      if (kx >= 0 && kx <= 1 && ky >= 0 && ky <= 1) return i
    }
    return -1
  }

  /** A sticker's center in the sticker UVs. */
  stickerCenter(index: number): THREE.Vector2 | null {
    return this.stickerFrames()[index]?.center ?? null
  }

  /**
   * Moves a sticker so its center is at `center` (sticker UVs, within the editor's range) and shows it there; returns
   * its new offset from its slot (the editor's Move ↔ / ↕).
   * @param index the sticker
   * @param center where its center goes
   */
  moveSticker(index: number, center: THREE.Vector2): [number, number] | null {
    const frame = this.stickerFrames()[index]
    if (!frame) return null
    const clamp = (v: number, r: number) => +Math.max(-r, Math.min(r, v)).toFixed(4)
    const offset: [number, number] = [clamp(center.x - 0.5 - frame.slotOffset[0], STICKER_MOVE_RANGE[0]), clamp(center.y - 0.5 - frame.slotOffset[1], STICKER_MOVE_RANGE[1])]
    this.stickers = this.stickers.map((o, i) => (i === index ? { ...o, offset } : o))
    void this.applyStickers()
    return offset
  }
  /** The item's sticker slots (empty when it has no markup yet). */
  stickerSlots(): number {
    return this.markup()?.stickerSlots.length ?? 0
  }

  /** Where stickers and charms go on the current weapon: the catalog model's markup, or the hand-made one. */
  private markup(): WeaponMarkup | undefined {
    const it = this.target().item
    if (!it || it.style === 'glove') return undefined
    if (!it.drawCalls) return MARKUP[it.id]
    if (!it.stickerMask && !it.keychainAnchors?.length) return undefined
    const anchors = it.keychainAnchors ?? []
    return {
      stickerMask: it.stickerMask ?? '', stickerSlots: it.stickerMask ? it.stickerSlots ?? [] : [], keychain: [0, 0, 0],
      keychainAnchors: anchors.map((a) => a.corners as [number, number, number][]),
      keychainDefault: Math.max(0, anchors.findIndex((a) => a.default)),
    }
  }

  private texture(path: string, srgb: boolean): Promise<THREE.Texture> {
    const key = path + (srgb ? '#srgb' : '')
    let t = this.texCache.get(key)
    if (!t) { t = this.loader.textures.load(path, srgb); this.texCache.set(key, t) }
    return t
  }

  private async applyStickers(): Promise<void> {
    const markup = this.markup()
    const list = this.stickers
    const weapons = () => this.sink.finishes.filter((f): f is WeaponFinish => f instanceof WeaponFinish).slice(0, 1)
    const token = ++this.stickerToken; if (!markup || !list.length || !markup.stickerSlots.length) { for (const f of weapons()) f.setStickers(null); return }
    const [looks, mask] = await Promise.all([Promise.all(list.map((o) => this.stickerLook(o.id))), this.texture(markup.stickerMask, false)])
    if (token !== this.stickerToken) return
    const key = list.map((o) => o.id).join('|')
    if (this.stickerSet?.key !== key) {
      const old = this.stickerSet
      this.stickerSet = { key, textures: packStickers(this.renderer, looks.map((l) => l.sources)) }
      if (old) queueMicrotask(() => old.textures.dispose())
    }
    const textures = this.stickerSet.textures
    for (const f of weapons()) f.setStickers({
      textures, mask,
      list: list.map((o, i) => {
        const slot = markup.stickerSlots[Math.max(0, Math.min(o.slot, markup.stickerSlots.length - 1))]
        return {
          def: looks[i].def, wear: o.wear,
          scale: slot.scale / Math.max(0.05, o.scale ?? 1),
          offset: [slot.offset[0] + o.offset[0], slot.offset[1] + o.offset[1]] as [number, number],
          rotation: slot.rotation + o.rotation / 360,
        }
      }),
    })
  }
  stickerLook(id: string): Promise<{ def: StickerDef; sources: StickerSources }> {
    let look = this.stickerLooks.get(id)
    if (!look) {
      look = (async () => {
        const local = id.startsWith('data:image/png;')
        const [att, template] = await Promise.all([
          loadAttachments(this.assetBase, this.loader.signal),
          loadStickerDef(this.assetBase, local ? 'comm01_howling_dawn' : id, this.loader.signal),
        ])
        const def = local ? { ...template, id, color: id, normalRough: undefined, selfIllum: false, autoFit: false } : template
        const sources = await loadStickerSources(def, att.scratches, (p, srgb) => this.loader.textures.load(p, srgb))
        return { def, sources }
      })()
      look.catch(() => this.stickerLooks.delete(id))
      this.stickerLooks.set(id, look)
    }
    return look
  }
}
