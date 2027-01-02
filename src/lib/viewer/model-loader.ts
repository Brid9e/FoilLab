import { GloveFinish, LAYER_SETS, packLayers, type Vmat } from '@/lib/materials/glove'
import { GloveV2Finish } from '@/lib/materials/glove2'
import * as THREE from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { abortError, assetFetch, throwIfAborted } from '@/lib/assets/packs'
import { GAME_ROOT, VIEWER_DATA, type DrawCall } from '@/lib/data/catalog'
import { SHARED, type GloveItem } from '@/lib/data/items'
import { kitRolls, valveRandom, weaponRolls } from '@/lib/data/rng'
import { WeaponComposite } from '@/lib/materials/composite'
import { WeaponFinish, type WeaponItem } from '@/lib/materials/weapon'
import { hiddenPart, LOOSE_PIECES, nameDrawCalls, removeDetachedIslands, trianglesOnSide } from '@/lib/viewer/geometry'
import type { TextureSource } from '@/lib/viewer/textures'
import type { SkinViewerOptions } from '@/lib/viewer/viewer-options'
/** Rolls a weapon finish's pattern for its item (the kit's roll plan, or the weapon's). */
export function setWeaponSeed(finish: WeaponFinish, item: WeaponItem, seed: number, render = true): void {
  finish.setSeed(item.rollPlan ? kitRolls(seed, item.rollPlan) : weaponRolls(seed))
  finish.setSeedNumber(seed, render)
}
export type Finish = WeaponFinish | GloveFinish | GloveV2Finish
export const isGlove = (f: Finish): f is GloveFinish | GloveV2Finish => f instanceof GloveFinish || f instanceof GloveV2Finish

/** Rolls a glove finish's pattern: the right hand takes the next seed, as in the game. */
export function setGloveSeed(finish: GloveFinish | GloveV2Finish, seed: number): void {
  if (finish instanceof GloveV2Finish) finish.rollSeed(seed)
  else finish.setSeed(valveRandom(finish.side === 'right' ? seed + 1 : seed))
}

export interface LoadSink { finishes: Finish[]; disposables: (()=>void)[] }
export class ModelLoader {
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly textures: TextureSource,
    readonly gltf: GLTFLoader,
    private readonly opts: SkinViewerOptions,
    private readonly sink: LoadSink,
    readonly signal?: AbortSignal,
  ) {}
  private async loadModel(url: string): Promise<THREE.Object3D> {
    throwIfAborted(this.signal)
    const res = await assetFetch(url, { signal: this.signal })
    if (!res.ok) throw new Error(`Model: HTTP ${res.status}`)
    const buffer = await res.arrayBuffer()
    throwIfAborted(this.signal)
    const gltf = await this.gltf.parseAsync(buffer, this.opts.assetBase)
    throwIfAborted(this.signal)
    if (this.signal?.aborted) throw abortError()
    return gltf.scene
  }
  plainMaterial(call: DrawCall): THREE.Material {
    const character = call.shader === 'csgo_character.vfx'
    const m = new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 1, name: call.material.split('/').pop() })
    if (call.tint) m.color.setRGB(call.tint[0], call.tint[1], call.tint[2], THREE.SRGBColorSpace)
    const t = this.textures
    const set = (key: 'map' | 'normalMap' | 'roughnessMap' | 'aoMap', path: string | null | undefined, srgb: boolean) => {
      if (!path) return
      t.load(GAME_ROOT + path, srgb).then((tex) => { m[key] = tex; if (key === 'roughnessMap') m.metalnessMap = tex; m.needsUpdate = true }).catch(() => {})
    }
    const anisoGloss = { value: null as THREE.Texture | null }
    if (character && call.aniso) {
      t.load(GAME_ROOT + call.aniso, false).then((tex) => { anisoGloss.value = tex }).catch(() => {})
      m.customProgramCacheKey = () => 'character-aniso'
    }
    m.onBeforeCompile = (shader) => {
      if (character && call.aniso) {
        shader.uniforms.anisoGloss = anisoGloss
        shader.fragmentShader = 'uniform sampler2D anisoGloss;\n' + shader.fragmentShader
      }
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <roughnessmap_fragment>', character && call.aniso ? `#include <roughnessmap_fragment>
          #ifdef USE_NORMALMAP
            roughnessFactor = clamp(texture2D(anisoGloss, vNormalMapUv).r, 0.04, 1.0);
          #endif` : character ? `#include <roughnessmap_fragment>
          #ifdef USE_NORMALMAP
            roughnessFactor = clamp(texture2D(normalMap, vNormalMapUv).a, 0.04, 1.0);
          #endif` : `#include <roughnessmap_fragment>
          #ifdef USE_ROUGHNESSMAP
            roughnessFactor = texture2D(roughnessMap, vRoughnessMapUv).r;
          #endif`)
        .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
          #ifdef USE_METALNESSMAP
            metalnessFactor = texture2D(metalnessMap, vMetalnessMapUv).${character ? 'r' : 'g'};
          #endif`)
    }
    set('map', call.color, true)
    set('normalMap', call.normal, false)
    set('roughnessMap', call.rough, false)
    set('aoMap', call.ao, false)
    this.sink.disposables.push(() => m.dispose())
    return m
  }

  /** One weapon finish (the paint's textures and composite) for an item. */
  private async weaponFinish(item: WeaponItem): Promise<WeaponFinish> {
    const t = this.textures
    const paintPath = 'paint' in item ? item.paint : undefined
    const masksPath = 'masks' in item ? item.masks : undefined
    const posPath = 'pos' in item ? item.pos : undefined
    const surfacePath = 'surface' in item ? item.surface : undefined
    const [paint, wear, grunge, base, normal, orm, rough, ao, masks, pos, surface] = await Promise.all([
      paintPath ? t.load(paintPath, ['custom', 'gunsmith', 'patina'].includes(item.style)) : t.blank,
      t.load(item.wearTexture ?? SHARED.wear, false), t.load(item.grungeTexture ?? SHARED.grunge, true),
      t.load(item.base, true), t.optional(item.normal, false), t.optional(item.orm, false), t.optional(item.rough, false),
      t.optional(item.ao, true),
      masksPath ? t.load(masksPath, false) : t.blank,
      posPath ? t.exr(posPath) : t.blank,
      surfacePath ? t.load(surfacePath, false) : t.blank,
    ])
    const composite = item.style === 'composite'
      ? await WeaponComposite.create(this.renderer, this.opts.assetBase, item.composite, (path, srgb) => (path.endsWith('.exr') ? t.exr(path) : t.load(path, srgb)), this.signal)
      : null
    const glitterPath = item.style === 'composite' ? item.composite.materialTextures?.g_tGlitterNormal : undefined
    const glitterNormal = glitterPath ? await t.load(glitterPath, false) : null
    return new WeaponFinish(item, {
      paint, wear, grunge, base, ao, masks, pos, surface,
      normal: item.normal ? normal : null, orm: item.orm ? orm : null, rough: item.rough ? rough : null,
    }, this.opts, glitterNormal, composite)
  }
  async weapon(item: WeaponItem): Promise<THREE.Object3D> {
    const t = this.textures
    const finish = await this.weaponFinish(item)
    this.sink.finishes.push(finish)
    const partFinishes: Record<string, WeaponFinish> = {}
    for (const [material, part] of Object.entries(item.parts ?? {})) {
      if (part.style === 'glove') continue
      partFinishes[material] = await this.weaponFinish(part as WeaponItem)
      this.sink.finishes.push(partFinishes[material])
    }
    const root = await this.loadModel(t.url(this.opts.modelOverride ?? item.model))
    const hide = (item.mesh ?? 'body_legacy') === 'body_hd' ? /body_legacy/ : /body_hd/
    if (item.drawCalls) nameDrawCalls(root, item.drawCalls)
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      if (item.drawCalls) {
        const call = o.userData.drawCall as { mesh: string; call?: DrawCall } | undefined
        if (!call || call.mesh !== item.mesh || !call.call || call.call.sticker || hiddenPart(item, call.mesh, call.call)) { o.visible = false; return }
        if (call.mesh === 'body_hd' && LOOSE_PIECES.test(item.id)) removeDetachedIslands(o.geometry)
      } else if (hide.test(o.name) || hide.test(o.parent?.name ?? '')) { o.visible = false; return }
      WeaponFinish.preparePaintUv(o.geometry, this.opts.paintUv1)
      const call = o.userData.drawCall?.call as DrawCall | undefined
      const first = item.drawCalls?.[item.mesh ?? '']?.find((c) => !c.sticker && !c.missing)
      if (call && first && call.material !== first.material) {
        o.material = partFinishes[call.material]?.material ?? this.plainMaterial(call)
      } else o.material = finish.material
    })
    return root
  }
  async gloves(item: GloveItem): Promise<THREE.Object3D> {
    const group = new RegExp('viewmodel')
    const t = this.textures
    const src = item
    const vmat = !item
      ? null
      : typeof item.vmat === 'string'
        ? await (async () => {
            const res = await assetFetch(t.url(item.vmat as string), { signal: this.signal })
            if (!res.ok) throw new Error('vmat: HTTP ' + res.status)
            return (await res.json()) as Vmat
          })()
        : item.vmat
    throwIfAborted(this.signal)
    const entries = await Promise.all(Object.entries(vmat?.textures ?? {}).map(async ([name, path]) =>
      [name, await t.load(item!.textureRoot + path.replace(/\.vtex$/, '.png'), false)] as const))
    const textures: Record<string, THREE.Texture> = Object.fromEntries(entries)
    for (const set of !item || item.v2 ? [] : LAYER_SETS) {
      const packed = packLayers(this.renderer, [1, 2, 3, 4].map((i) => textures[set + i]))
      textures[set] = packed.texture
      this.sink.disposables.push(packed.dispose)
    }
    const scene = await this.loadModel(t.url(src.model))
    if (src.drawCalls) nameDrawCalls(scene, src.drawCalls)
    scene.updateMatrixWorld(true)
    const pieces: { material: 'left' | 'right' | 'arm'; geometry: THREE.BufferGeometry; call?: DrawCall }[] = []
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !group.test(o.parent?.name ?? '') && !group.test(o.name)) return
      const m = /glove_\w+_(left|right)$/.exec((o.material as THREE.Material).name ?? '')
      if (m) pieces.push({ material: m[1] as 'left' | 'right' | 'arm', geometry: o.geometry.toNonIndexed().applyMatrix4(o.matrixWorld) })
    })
    if (!pieces.length) throw new Error('No glove meshes in ' + src.model)
    const finishes: Partial<Record<'left' | 'right', GloveFinish | GloveV2Finish>> = {}
    if (item?.v2) {
      for (const side of ['left', 'right'] as const) {
        finishes[side] = await GloveV2Finish.create(this.renderer, this.opts.assetBase, item.v2, side, (p, srgb) => t.load(p, srgb), this.signal)
        this.sink.finishes.push(finishes[side]!)
      }
    }
    const finishFor = (side: 'left' | 'right' | 'arm') => {
      if (side === 'arm') throw new Error('arms have no glove finish')
      if (!finishes[side]) { finishes[side] = new GloveFinish(item!, vmat!, textures, side); this.sink.finishes.push(finishes[side]!) }
      return finishes[side]!
    }
    const root = new THREE.Group()
    ;(['left', 'right'] as const).forEach((side, i) => {
      const hand = new THREE.Group()
      for (const piece of pieces) {
        const g = trianglesOnSide(piece.geometry, side === 'left' ? 1 : -1)
        if (g) hand.add(new THREE.Mesh(g, finishFor(piece.material).material))
      }
      if (!hand.children.length) return
      const box = new THREE.Box3().setFromObject(hand)
      const c = box.getCenter(new THREE.Vector3())
      for (const child of hand.children) (child as THREE.Mesh).geometry.translate(-c.x, -c.y, -c.z)

      hand.rotation.set(0, side==='right'?-Math.PI/2:Math.PI/2,Math.PI)
      const axis=handAxis(hand)
      if(axis)hand.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(axis,new THREE.Vector3(0,1,0)))
      const slot = new THREE.Group()
      slot.add(hand)
      slot.position.x = (i - 0.5) * box.getSize(new THREE.Vector3()).x * 1.35
      root.add(slot)
    })
    return root
  }
}

function handAxis(hand: THREE.Object3D): THREE.Vector3 | null {
  hand.updateMatrixWorld(true)
  const toParent = hand.parent ? hand.parent.matrixWorld.clone().invert() : new THREE.Matrix4()
  const points: THREE.Vector3[] = []
  hand.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    const position = o.geometry.getAttribute('position')
    if (!position) return
    const m = toParent.clone().multiply(o.matrixWorld)
    const step = Math.max(1, Math.floor(position.count / 4000))
    for (let i = 0; i < position.count; i += step) points.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(m))
  })
  if (points.length < 20) return null
  let up = new THREE.Vector3(0, 1, 0)
  for (let pass = 0; pass < 3; pass++) {
    const sorted = [...points].sort((a, b) => a.dot(up) - b.dot(up))
    const n = Math.max(1, Math.floor(sorted.length * 0.1))
    const centroid = (list: THREE.Vector3[]) => list.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(list.length)
    const axis = centroid(sorted.slice(-n)).sub(centroid(sorted.slice(0, n)))
    if (axis.lengthSq() === 0) return null
    up = axis.normalize()
  }
  return up
}
