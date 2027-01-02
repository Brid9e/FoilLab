import * as THREE from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { fitToCap } from './texture-budget'
import { abortError, assetFetch, isAbortError, throwIfAborted } from '@/lib/assets/packs'

/** The textures are served as WebP (steam-tools/cs2-3d-pipeline/build_webp.mjs converts them): the data's .png paths load as .webp. */
export const imagePath = (path: string): string => path.replace(/\.png$/i, '.webp')

/** Loads textures relative to an asset base, with the glTF UV convention (no vertical flip). */
export class TextureSource {
  private readonly cache = new Map<string, Promise<THREE.Texture>>()
  private readonly owned = new Set<THREE.Texture>()
  dispose() {
    this.blank.dispose()
    for (const t of this.owned) {
      const image = t.image as unknown as { close?: () => void }
      if (typeof image?.close === 'function') image.close()
      t.dispose()
    }
    this.owned.clear()
    this.cache.clear()
  }
  private readonly anisotropy: number
  /** 1×1 white, for optional inputs an item doesn't have. */
  readonly blank: THREE.DataTexture

  constructor(private readonly base: string, renderer: THREE.WebGLRenderer, private readonly signal?: AbortSignal) {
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
    throwIfAborted(this.signal)
    const urls = path.startsWith('data:image/png;') ? [path] : [this.url(imagePath(path)), this.url(path)]
    let lastError: unknown
    for (const url of [...new Set(urls)]) {
      try {
        const res = await assetFetch(url, { signal: this.signal })
        throwIfAborted(this.signal)
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const blob = await res.blob()
        throwIfAborted(this.signal)
        let image: ImageBitmap
        try {
          image = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'default' })
        } catch {
          // Some browsers reject the options bag.
          image = await createImageBitmap(blob)
        }
        if (this.signal?.aborted) {
          image.close()
          throw abortError()
        }
        const px = fitToCap(image)
        let t: THREE.Texture
        if (px) {
          image.close()
          t = new THREE.DataTexture(px.data, px.width, px.height)
          t.magFilter = THREE.LinearFilter
          t.minFilter = THREE.LinearMipmapLinearFilter
          t.generateMipmaps = true
          t.needsUpdate = true
        } else {
          t = new THREE.Texture(image as unknown as TexImageSource)
          t.needsUpdate = true
        }
        t.flipY = false
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
        t.wrapS = t.wrapT = THREE.RepeatWrapping
        t.anisotropy = this.anisotropy
        this.owned.add(t)
        return t
      } catch (err) {
        if (isAbortError(err) || this.signal?.aborted) throw abortError()
        lastError = err
      }
    }
    throw new Error('Missing ' + this.url(path) + (lastError instanceof Error ? ': ' + lastError.message : ''))
  }

  optional(path: string | undefined, srgb: boolean): Promise<THREE.Texture> {
    return path ? this.load(path, srgb) : Promise.resolve(this.blank)
  }

  /** Float EXR (the composite "pos" inputs). */
  async exr(path: string): Promise<THREE.Texture> {
    throwIfAborted(this.signal)
    const url = this.url(path)
    const res = await assetFetch(url, { signal: this.signal })
    if (!res.ok) throw new Error('Missing ' + url)
    const buffer = await res.arrayBuffer()
    throwIfAborted(this.signal)
    let parsed
    try {
      parsed = new EXRLoader().setDataType(THREE.FloatType).parse(buffer)
    } catch {
      throw new Error('Missing ' + url)
    }
    const { data, height, width, format } = parsed as unknown as {
      data: Float32Array
      width: number
      height: number
      format: THREE.PixelFormat
    }
    const t = new THREE.DataTexture(data, width, height, format, THREE.FloatType)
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
