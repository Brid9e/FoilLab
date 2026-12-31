import * as THREE from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { fitToCap } from './texture-budget'

/** The textures are served as WebP (steam-tools/cs2-3d-pipeline/build_webp.mjs converts them): the data's .png paths load as .webp. */
export const imagePath = (path: string): string => path.replace(/\.png$/i, '.webp')

/** Loads textures relative to an asset base, with the glTF UV convention (no vertical flip). */
export class TextureSource {
  private readonly cache = new Map<string, Promise<THREE.Texture>>()
  private readonly owned = new Set<THREE.Texture>()
  dispose() {
    this.blank.dispose()
    for (const t of this.owned) t.dispose()
    this.owned.clear()
    this.cache.clear()
  }
  private readonly loader = new THREE.TextureLoader().setCrossOrigin('anonymous')
  private readonly anisotropy: number
  /** 1×1 white, for optional inputs an item doesn't have. */
  readonly blank: THREE.DataTexture

  constructor(private readonly base: string, renderer: THREE.WebGLRenderer) {
    this.anisotropy = renderer.capabilities.getMaxAnisotropy()
    this.blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    this.blank.needsUpdate = true
  }

  url(path: string): string {
    return path.startsWith("data:image/png;") ? path : this.base + path
  }

  /** srgb: color data (albedo, paint); otherwise raw data (masks, normals, weights). */
  load(path: string, srgb: boolean): Promise<THREE.Texture> {
    const key = (srgb ? 'color:' : 'data:') + path
    let entry = this.cache.get(key)
    if (!entry) {
      entry = this.decode(path, srgb)
      this.cache.set(key, entry)
      entry.catch(() => this.cache.delete(key))
    }
    return entry
  }

  private async decode(path: string, srgb: boolean): Promise<THREE.Texture> {
    const url = this.url(path)
    /** The .webp, else the .png (not converted yet). */
    const loaded = await this.loader.loadAsync(this.url(imagePath(path)))
      .catch(() => this.loader.loadAsync(url))
      .catch(() => { throw new Error('Missing ' + url) })
    const px = fitToCap(loaded.image as HTMLImageElement)
    const t = px ? new THREE.DataTexture(px.data, px.width, px.height) : loaded
    if (px) {
      t.magFilter = THREE.LinearFilter
      t.minFilter = THREE.LinearMipmapLinearFilter
      t.generateMipmaps = true
      t.needsUpdate = true
    }
    t.flipY = false
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = this.anisotropy
    this.owned.add(t)
    return t
  }

  optional(path: string | undefined, srgb: boolean): Promise<THREE.Texture> {
    return path ? this.load(path, srgb) : Promise.resolve(this.blank)
  }

  /** Float EXR (the composite "pos" inputs). */
  async exr(path: string): Promise<THREE.Texture> {
    const url = this.url(path)
    const t = await new EXRLoader().setDataType(THREE.FloatType).loadAsync(url).catch(() => { throw new Error('Missing ' + url) })
    const { data, height } = t.image as unknown as { data: Float32Array; height: number }
    const row = data.length / height
    const tmp = new Float32Array(row)
    for (let y = 0; y < height >> 1; y++) {
      const a = y * row, b = (height - 1 - y) * row
      tmp.set(data.subarray(a, a + row))
      data.copyWithin(a, b, b + row)
      data.set(tmp, b)
    }
    t.flipY = false
    t.colorSpace = THREE.NoColorSpace
    t.needsUpdate = true
    this.owned.add(t)
    return t
  }
}
