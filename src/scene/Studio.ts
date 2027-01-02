import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { catalogItem, loadItemData, loadKitData } from '@/lib/data/catalog'
import { TextureSource } from '@/lib/viewer/textures'
import { isGlove, setGloveSeed, ModelLoader, setWeaponSeed, type LoadSink } from '@/lib/viewer/model-loader'
import { WeaponAttachments } from '@/lib/viewer/weapon-attachments'
import { AttachmentEditor, type EditorEvents } from '@/lib/viewer/attachment-editor'
import { base, guns, type Design } from '../types'
import { lights, outputSize, renderPhoto, type Shot } from './photo'
import { IS_MOBILE_DEVICE } from '../lib/device'
import { isAbortError, throwIfAborted } from '@/lib/assets/packs'

export type Status = 'loading' | 'updating' | 'ready' | 'failed'
export class Studio {
  private renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(30, 1, 0.05, 2000)
  private controls = new OrbitControls(this.camera, this.renderer.domElement)
  private env: T.WebGLRenderTarget
  private key = new T.DirectionalLight()
  private fill = new T.DirectionalLight()
  private rim = new T.DirectionalLight(0xe8efff, 2.1)
  private frame = 0
  private observer = new ResizeObserver(() => this.resize())
  private extent = new T.Vector3()
  private distance = 1
  private busy = false
  private disposed = false
  private shown?: Design
  private wanted?: Design
  private active?: { holder: T.Group; apply: (d: Design) => Promise<void>; dispose: () => void }
  private loading?: { design: Design; controller: AbortController }
  private activeController?: AbortController
  private theme = 0
  private viewListeners = new Set<(q: T.Quaternion) => void>()
  constructor(
    private host: HTMLElement,
    private events: EditorEvents,
    private status: (s: Status) => void,
  ) {
    const r = this.renderer
    this.host.appendChild(r.domElement)
    r.setPixelRatio(Math.min(devicePixelRatio, 2))
    r.toneMapping = T.ACESFilmicToneMapping
    r.outputColorSpace = T.SRGBColorSpace
    const pmrem = new T.PMREMGenerator(r),
      room = new RoomEnvironment()
    this.env = pmrem.fromScene(room, 0.04)
    this.scene.environment = this.env.texture
    this.scene.environmentIntensity = 0.43
    room.dispose()
    pmrem.dispose()
    this.scene.add(this.key, this.rim, this.fill)
    this.key.position.set(-3, 5, 4)
    this.rim.position.set(1, 3, -4)
    this.fill.position.set(4, -1, 1)
    this.controls.addEventListener('change', this.draw)
    this.controls.zoomSpeed = 0.7
    this.controls.screenSpacePanning = true
    this.light(0)
    this.observer.observe(host)
    this.resize()
  }
  light(index: number) {
    this.theme = index
    const m = lights[index]
    this.key.color.setHex(m.key)
    this.key.intensity = index === 2 ? 3 : 1.85
    this.fill.color.setHex(m.fill)
    this.fill.intensity = index === 2 ? 3 : 1.2
    this.renderer.toneMappingExposure = m.exposure
    this.draw()
  }
  private draw = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        this.renderer.render(this.scene, this.camera)
        if (this.viewListeners.size) {
          const q = this.camera.quaternion.clone()
          this.viewListeners.forEach((notify) => notify(q))
        }
      })
  }
  observeView(listener: (q: T.Quaternion) => void) {
    this.viewListeners.add(listener)
    listener(this.camera.quaternion.clone())
    return () => {
      this.viewListeners.delete(listener)
    }
  }
  viewQuaternion() {
    return this.camera.quaternion.clone()
  }
  // OrbitControls keeps its own copy of the camera's up vector. Refresh it so
  // free rotation from the orientation ball carries over to normal orbiting.
  private syncOrbitUp() {
    const controls = this.controls as unknown as { _quat?: T.Quaternion; _quatInverse?: T.Quaternion }
    if (!controls._quat || !controls._quatInverse) return
    controls._quat.setFromUnitVectors(this.camera.up, new T.Vector3(0, 1, 0))
    controls._quatInverse.copy(controls._quat).invert()
  }
  private turnView(q: T.Quaternion) {
    const target = this.controls.target
    this.camera.position.sub(target).applyQuaternion(q).add(target)
    this.camera.up.applyQuaternion(q).normalize()
    this.camera.quaternion.premultiply(q)
    this.syncOrbitUp()
    this.controls.update()
    this.draw()
  }
  // Free trackball rotation around the screen's own axes (includes roll).
  rotateView(dxDeg: number, dyDeg: number, rollDeg = 0) {
    const q = this.camera.quaternion
    const up = new T.Vector3(0, 1, 0).applyQuaternion(q)
    const right = new T.Vector3(1, 0, 0).applyQuaternion(q)
    const turn = new T.Quaternion().setFromAxisAngle(right, -T.MathUtils.degToRad(dyDeg))
    turn.multiply(new T.Quaternion().setFromAxisAngle(up, -T.MathUtils.degToRad(dxDeg)))
    if (rollDeg) {
      const back = new T.Vector3(0, 0, 1).applyQuaternion(q)
      turn.premultiply(new T.Quaternion().setFromAxisAngle(back, -T.MathUtils.degToRad(rollDeg)))
    }
    this.turnView(turn)
  }
  snapView(axis: 'x' | 'y' | 'z', sign: 1 | -1 = 1) {
    const dir = new T.Vector3(axis === 'x' ? sign : 0, axis === 'y' ? sign : 0, axis === 'z' ? sign : 0)
    const distance = this.camera.position.distanceTo(this.controls.target)
    const vertical = Math.abs(dir.y) > 0.9
    this.camera.up.set(0, vertical ? 0 : 1, vertical ? -sign : 0)
    this.camera.position.copy(this.controls.target).addScaledVector(dir, distance)
    this.syncOrbitUp()
    this.controls.update()
    this.draw()
  }
  private resize() {
    const w = this.host.clientWidth || 1,
      h = this.host.clientHeight || 1
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (this.extent.x) this.reset()
    this.draw()
  }
  reset() {
    const v = this.extent
    if (!v.x) return
    const tan = Math.tan((this.camera.fov * Math.PI) / 360)
    this.distance =
      v.z * 0.45 + Math.max(v.y / (v.y / v.x > 0.45 ? 0.5 : 0.62), v.x / (this.camera.aspect * 0.91)) / (2 * tan)
    this.controls.target.set(0, 0, 0)
    this.controls.minDistance = this.distance * 0.18
    this.controls.maxDistance = this.distance * 2.5
    this.camera.up.set(0, 1, 0)
    this.syncOrbitUp()
    this.camera.position.set(0.045, 0.33, 1).setLength(this.distance)
    this.controls.update()
    this.draw()
  }
  zoom(factor: number) {
    const c = this.controls
    this.camera.position.sub(c.target).multiplyScalar(factor).add(c.target)
    c.update()
  }
  private static sameModel(a: Design | undefined, b: Design | undefined) {
    return !!a && !!b && a.gun === b.gun && a.skin === b.skin
  }
  // Only one large GLB / paint-kit decode at a time. Switching gun or skin aborts the
  // in-flight requests of the previous model so the new one can start immediately.
  async sync(d: Design) {
    this.wanted = d
    if (this.disposed) return
    if (this.busy) {
      if (this.loading && !Studio.sameModel(this.loading.design, d)) this.loading.controller.abort()
      if (this.active && !Studio.sameModel(this.shown, d)) this.activeController?.abort()
      return
    }
    this.busy = true
    try {
      while (!this.disposed) {
        const target = this.wanted
        if (!target) break
        if (!this.active || !Studio.sameModel(this.shown, target)) {
          this.status('loading')
          this.loading?.controller.abort()
          this.loading = undefined
          if (this.active) {
            this.activeController?.abort()
            this.active.dispose()
            this.active = undefined
            this.activeController = undefined
          }
          this.shown = undefined
          this.draw()
          const controller = new AbortController()
          this.loading = { design: target, controller }
          let next: Awaited<ReturnType<Studio['load']>>
          try {
            next = await this.load(target, controller.signal)
          } catch (error) {
            const wasAborted = controller.signal.aborted
            if (this.loading?.controller === controller) this.loading = undefined
            controller.abort()
            if (this.disposed) break
            if (wasAborted || isAbortError(error) || !Studio.sameModel(this.wanted, target)) continue
            console.error(error)
            this.status('failed')
            break
          }
          if (this.loading?.controller === controller) this.loading = undefined
          if (controller.signal.aborted || this.disposed || !Studio.sameModel(this.wanted, target)) {
            controller.abort()
            next.dispose()
            continue
          }
          this.active = next
          this.activeController = controller
          this.shown = target
          this.extent.copy(next.size)
          this.reset()
        }
        if (!this.active) continue
        const latest: Design | undefined = this.wanted
        if (!latest || !Studio.sameModel(this.shown, latest)) continue
        if (latest.stickers.some((s, i) => s.id !== this.shown?.stickers[i]?.id)) this.status('updating')
        try {
          await this.active.apply(latest)
        } catch (error) {
          if (this.disposed) break
          if (this.activeController?.signal.aborted || !Studio.sameModel(this.wanted, latest)) continue
          console.error(error)
          this.activeController?.abort()
          this.active.dispose()
          this.active = undefined
          this.activeController = undefined
          this.shown = undefined
          this.status('failed')
          break
        }
        if (this.disposed) break
        if (!Studio.sameModel(this.shown, latest)) continue
        if (!Studio.sameModel(this.wanted, latest)) continue
        this.shown = latest
        if (this.wanted === latest) {
          this.draw()
          this.status('ready')
          break
        }
      }
    } finally {
      this.busy = false
    }
  }
  private async load(d: Design, signal: AbortSignal, interactive = true) {
    const gun = guns[d.gun],
      skin = gun.skins[d.skin]
    const [meta, kit] = await Promise.all([
      loadItemData(base, gun.id, signal),
      loadKitData(base, skin.kit, signal),
    ])
    throwIfAborted(signal)
    const item = catalogItem(meta, kit, d.seed)

    // AK models have four preset anchors. Use a separate editable UV anchor for the magazine.
    const slots = item.style === 'glove' ? undefined : item.stickerSlots
    if (slots?.length && gun.id === 'weapon_ak47')
      slots[4] = { ...slots[3], offset: [0.022, -0.353], rotation: 0, scale: 17.2 }
    if (slots?.length && gun.id === 'weapon_deagle')
      slots[4] = { ...slots[3], offset: [-0.142, -0.368], scale: 10, rotation: 0 }
    const sink: LoadSink = { finishes: [], disposables: [] }
    const textures = new TextureSource(base, this.renderer, signal)
    const loader = new ModelLoader(
      this.renderer,
      textures,
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
      { assetBase: base },
      sink,
      signal,
    )
    let root: T.Object3D | undefined,
      editor: AttachmentEditor | undefined,
      attachments: WeaponAttachments | undefined
    const holder = new T.Group()
    const dispose = () => {
      holder.removeFromParent()
      editor?.dispose()
      attachments?.dispose()
      root?.traverse((o) => {
        if (o instanceof T.Mesh) o.geometry.dispose()
      })
      sink.finishes.forEach((f) => f.dispose())
      sink.disposables.forEach((fn) => fn())
      textures.dispose()
    }
    try {
      const model = (root = item.style === 'glove' ? await loader.gloves(item) : await loader.weapon(item))
      throwIfAborted(signal)
      const bounds = new T.Box3()
      if (gun.id === 'weapon_c4') model.quaternion.setFromAxisAngle(new T.Vector3(0, 1, 1).normalize(), Math.PI)
      if (gun.type === '匕首') {
        const v = new T.Box3().setFromObject(model).getSize(new T.Vector3())
        if (v.y > Math.max(v.x, v.z)) {
          if (v.x <= v.z) model.rotation.x = -Math.PI / 2
          else model.rotation.z = Math.PI / 2
        }
      }
      model.updateMatrixWorld(true)
      model.traverseVisible((o) => {
        if (o instanceof T.Mesh) bounds.expandByObject(o)
      })
      const size = bounds.getSize(new T.Vector3())
      model.position.sub(bounds.getCenter(new T.Vector3()))
      const yaw = new T.Group()
      if (gun.type !== '手套' && size.z > size.x) yaw.rotation.y = -Math.PI / 2
      yaw.add(model)
      holder.add(yaw)
      holder.rotation.z = gun.type === '手套' ? 0 : -0.205
      const attach = (attachments = new WeaponAttachments(this.renderer, loader, base, sink, () => ({
        item,
        weaponRoot: model,
      })))
      let previous: Design | undefined
      const apply = async (state: Design) => {
        if (interactive && !editor) {
          this.scene.add(holder)
          editor = new AttachmentEditor({
            container: this.host,
            canvas: this.renderer.domElement,
            camera: this.camera,
            controls: this.controls,
            attachments: attach,
            weaponRoot: () => model,
            allowed: () => gun.canSticker,
          })
          editor.setEnabled(this.events)
        }
        for (const f of sink.finishes) {
          const updateFloat = previous?.wear !== state.wear
          if (previous?.seed !== state.seed) {
            if (isGlove(f)) setGloveSeed(f, state.seed)
            else if (item.style !== 'glove') setWeaponSeed(f, item, state.seed, !updateFloat)
          }
          if (updateFloat) f.setFloat(state.wear)
          if (isGlove(f) && (updateFloat || previous?.seed !== state.seed)) f.update(this.renderer)
        }
        const stickersChanged = previous?.stickers !== state.stickers
        previous = state
        if (stickersChanged && gun.canSticker) await attach.setStickers(state.stickers)
      }
      return { holder, apply, dispose, size: new T.Vector3(Math.max(size.x, size.z), size.y, Math.min(size.x, size.z)) }
    } catch (err) {
      dispose()
      throw err
    }
  }

  async photoModel(d: Design, signal: AbortSignal) {
    const model = await this.load(d, signal, false)
    try {
      await model.apply(d)
      throwIfAborted(signal)
      return { holder: model.holder, dispose: model.dispose }
    } catch (error) {
      model.dispose()
      throw error
    }
  }

  photoSession() {
    // Freeze framing even if the viewport rotates while the dialog is open.
    const camera = this.camera.clone()
    const edge = Math.min(IS_MOBILE_DEVICE ? 1600 : 2560, this.renderer.capabilities.maxTextureSize)
    return {
      ...outputSize(camera.aspect, edge),
      render: (shot: Shot, preview: boolean, others: T.Group[] = []) => {
        if (!this.active || this.busy || this.disposed) throw Error('Model not ready')
        try {
          const size = preview ? Math.min(1024, edge) : edge
          return renderPhoto(this.renderer, camera.clone(), [this.active.holder, ...others], shot, this.extent.length(), size, this.env.texture)
        } finally {
          this.renderer.render(this.scene, this.camera)
        }
      },
    }
  }
  capture(width?: number) {
    this.renderer.render(this.scene, this.camera)
    const gl = this.renderer.domElement
    const canvas = document.createElement('canvas')
    canvas.width = width ?? gl.width
    canvas.height = Math.round((canvas.width * gl.height) / gl.width)
    const ctx = canvas.getContext('2d')!,
      w = canvas.width,
      h = canvas.height
    const g = ctx.createRadialGradient(w * 0.52, h * 0.45, 0, w * 0.5, h * 0.48, Math.max(h, w) * 0.64)
    const colors = lights[this.theme].bg
    g.addColorStop(0, colors[0])
    g.addColorStop(1, colors[1])
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(gl, 0, 0, w, h)
    return canvas
  }
  dispose() {
    this.disposed = true
    this.loading?.controller.abort()
    this.activeController?.abort()
    this.viewListeners.clear()
    this.observer.disconnect()
    this.controls.dispose()
    this.active?.dispose()
    cancelAnimationFrame(this.frame)
    this.env.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
