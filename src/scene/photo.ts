import * as T from 'three'
import { IS_MOBILE_DEVICE } from '../lib/device'
import type { CSSProperties } from 'react'

export const lights = [
  { name: '影棚', key: 0xfff9f6, fill: 0xc0d6ff, exposure: 0.98, bg: ['#50536c', '#181922'], sheet: '#f3f3ef', disc: '#f4371b' },
  { name: '日光', key: 0xfff1d6, fill: 0xffe0ad, exposure: 1.34, bg: ['#827869', '#29252a'], sheet: '#f8efd9', disc: '#ff871c' },
  { name: '霓虹', key: 0x92cfff, fill: 0xff5abe, exposure: 1.12, bg: ['#48427d', '#171327'], sheet: '#1c1c27', disc: '#995bff' },
]
export const defaultRig = { angle: 315, elevation: 48, power: 100, fill: 100, softness: 45, color: '#fff9f6' }
export type Rig = typeof defaultRig
export const defaultPose = { yaw: 0, pitch: 0, roll: 0, lift: 0 }
export type Pose = typeof defaultPose
export type Shot = { scene: number | 'real'; rig: Rig; simple: boolean; pose: Pose }
export const locations = [
  { name: '战火废墟', file: 'ruins', color: '#ffca92', fill: 0xaabed7, angle: 315 },
  { name: '沙漠前哨', file: 'outpost', color: '#ffdbab', fill: 0xffe5bc, angle: 50 },
  { name: '雨夜码头', file: 'harbor', color: '#96dbff', fill: 0xff5060, angle: 320 },
].map((entry, i) => ({
  ...entry, id: lights.length + i, url: import.meta.env.BASE_URL + 'scenes/' + entry.file + '.webp',
}))
export const locationFor = (scene: Shot['scene']) => locations.find((entry) => entry.id === scene)
const photos = new Map<string, HTMLImageElement>()
export async function prepareLocation(scene: Shot['scene']) {
  const location = locationFor(scene)
  if (!location || photos.has(location.url)) return
  const image = new Image()
  image.src = location.url
  await image.decode()
  photos.set(location.url, image)
}
type Lighting = { key: T.Color; fill: T.Color; power: number; bounce: number; spread: number }
type Cleanup = (resource: { dispose(): void }) => void

// Shared artwork for the viewport, scene swatches and full-resolution export.
const cuts = Array.from({ length: 8 }, (_, i) => [64 + i * 4.5, 0.45 + i * 0.45])
const posterStyles = lights.map(({ sheet, disc }) => {
  const stops = cuts.map(([x, width]) => `${disc} ${x}%, ${sheet} ${x}% ${x + width}%, ${disc} ${x + width}%`)
  return { '--sheet': sheet, '--disc': `linear-gradient(90deg, ${stops.join(',')})` } as CSSProperties
})
export const posterStyle = (index: number) => posterStyles[index]

function poster(ctx: CanvasRenderingContext2D, index: number, simple: boolean) {
  const { width: w, height: h } = ctx.canvas
  const { sheet, disc, bg } = lights[index]
  if (simple) {
    const g = ctx.createRadialGradient(w * .52, h * .45, 0, w * .5, h * .48, Math.max(h, w) * .64)
    g.addColorStop(0, bg[0])
    g.addColorStop(1, bg[1])
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    return
  }
  ctx.fillStyle = sheet
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  const size = Math.min(w * .48, h * .79)
  ctx.translate(w / 2, h / 2)
  ctx.beginPath()
  ctx.arc(0, 0, size / 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = disc
  ctx.fillRect(-size / 2, -size / 2, size, size)
  ctx.fillStyle = sheet
  for (const [x, width] of cuts) ctx.fillRect(size * (x / 100 - .5), -size / 2, width * size / 100, size)
  ctx.restore()
}

// Large luminous cards and dark gaps give polished surfaces broad, broken reflections.
function softboxes(renderer: T.WebGLRenderer, camera: T.Camera, light: Lighting, direction: T.Vector3, keep: Cleanup) {
  const room = new T.Scene()
  room.background = new T.Color().setRGB(0.052, 0.055, 0.062)
  const shape = new T.PlaneGeometry()
  keep(shape)
  function card(x: number, y: number, z: number, w: number, h: number, color: T.ColorRepresentation, power: number) {
    const material = new T.MeshBasicMaterial({ color })
    keep(material)
    material.color.multiplyScalar(power)
    const box = new T.Mesh(shape, material)
    box.position.set(x, y, z).normalize().multiplyScalar(5)
    box.lookAt(0, 0, 0)
    box.scale.set(w, h, 1)
    room.add(box)
  }
  const local = direction.clone().applyQuaternion(camera.quaternion.clone().invert())
  const size = 0.48 + light.spread
  card(local.x, local.y, local.z, 7 * size, 3.6 * size, light.key, 5 * light.power / (size * size))
  card(0, 3, -2, 12, 1.4, 0xe3edff, 6 * light.bounce)
  card(4, 1, 0, 1.6, 6, light.fill, 4 * light.bounce)
  card(-4, 0, -2, 2, 6, light.key, 3 * light.bounce)
  card(0, -3, 2, 8, 1.3, light.fill, 1.5 * light.bounce)
  card(1, -0.6, 4, 4.2, 2.6, 0xf7faff, 0.56 * light.bounce)
  room.quaternion.copy(camera.quaternion)
  const generator = new T.PMREMGenerator(renderer)
  keep(generator)
  const map = generator.fromScene(room, 0.025)
  keep(map)
  return map.texture
}

// Look up through the table towards the light. Depth is the distance to the
// underside of the nearest part, so the shadow softens as it lifts off the surface.
function blockers(renderer: T.WebGLRenderer, scene: T.Scene, direction: T.Vector3, span: number, keep: Cleanup) {
  const size = IS_MOBILE_DEVICE ? 512 : 1024
  const map = new T.WebGLRenderTarget(size, size, {
    depthTexture: new T.DepthTexture(size, size),
  })
  keep(map)
  const radius = span * 0.7
  const cam = new T.OrthographicCamera(-radius, radius, radius, -radius, 0, 4 * span)
  cam.position.copy(direction).multiplyScalar(-2 * span)
  cam.lookAt(0, 0, 0)
  renderer.setRenderTarget(map)
  renderer.render(scene, cam)
  renderer.setRenderTarget(null)
  return { depth: map.depthTexture, projection: cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse) }
}

const surfaceShader = `
  varying vec2 local;
  varying vec3 keyCoord, contactCoord;
  uniform sampler2D keyMap, contactMap;
  uniform vec3 keyColor, fillColor;
  uniform vec2 resolution, lightUV;
  uniform float spread;
  uniform bool onPaper, field;

  float hash(vec2 p) {
    vec3 h = fract(p.xyx * vec3(.1031,.1030,.0973));
    h += dot(h, h.yzx + 33.33);
    return fract((h.x + h.y) * h.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
               mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
  }
  float occlusion(sampler2D tex, vec3 coord, float spread, vec2 seed) {
    vec3 p = coord * .5 + .5;
    if (any(greaterThan(abs(p.xy-.5),vec2(.49)))) return 0.;
    float gap = 0., hits = 0.;
    const mat2 spin = mat2(-.73737,.67549,-.67549,-.73737);
    for(int i=0; i<12; ++i) {
      float z = texture2D(tex, p.xy + seed * (.001 + .0025 * float(i))).x;
      if(z < .9999) { gap += max(z - p.z, 0.); hits++; }
      seed = spin * seed;
    }
    if (hits == 0.) return 0.;
    float radius = clamp(gap / hits * spread, .0015, .047);
    float shade = 0.;
    for(int i=0; i<32; ++i) {
      float z = texture2D(tex,p.xy + seed * radius * sqrt((float(i)+.5)/32.)).x;
      shade += 1.-step(.9999,z);
      seed = spin * seed;
    }
    return shade / 32.;
  }
  void main() {
    vec2 uv = gl_FragCoord.xy / resolution;
    float angle = 6.2831853 * hash(gl_FragCoord.xy);
    vec2 seed = vec2(cos(angle),sin(angle));
    float key = occlusion(keyMap,keyCoord,.08+spread*1.55,seed);
    float contact = occlusion(contactMap,contactCoord,1.85,seed);
    if (onPaper) {
      gl_FragColor = vec4(0.,0.,0.,field ? .48*key + .42*contact : .26*key + .28*contact);
      return;
    }
    // Matte slate with a raking pool of light across the rough surface.
    float grain = noise(local*1500.)-.5;
    float pores = noise(local*640.)-.5;
    float stone = noise(local*16.)*.42 + noise(local*54.)*.33 + noise(local*155.)*.25;
    float finish = .87 + .24 * stone + .19 * grain + .13 * pores;
    vec2 d = uv - lightUV;
    float pool = exp(-2.4*dot(d,d));
    float edge = 1. - .68 * dot(uv-.5,uv-.5);
    vec3 slate = vec3(.33,.347,.37);
    vec3 color = slate * (.12 + keyColor*(.26+.71*pool)*(1.-key*.9) + fillColor*(.08+.24*uv.x));
    color *= finish * edge * (1.-.86*contact);
    gl_FragColor = vec4(color, 1.);
  }
`

function backdrop(renderer: T.WebGLRenderer, scene: T.Scene, span: number, normal: T.Vector3,
  direction: T.Vector3, light: Lighting, lightUV: T.Vector2, real: boolean, field: boolean, gap: number, keep: Cleanup) {
  let bottom = Infinity
  const point = new T.Vector3()
  scene.updateMatrixWorld()
  scene.traverseVisible((mesh) => {
    if (!(mesh instanceof T.Mesh)) return
    mesh.castShadow = mesh.receiveShadow = true
    // The cloned scene initially shares the editor's materials. Keep the
    // paint uniforms and shader hooks but isolate photo-specific settings.
    const source = mesh.material
    if (real && source instanceof T.MeshPhysicalMaterial) {
      const material = source.clone()
      keep(material)
      material.onBeforeCompile = (shader, gl) => {
        source.onBeforeCompile(shader, gl)
        shader.fragmentShader = '#define FOIL_PHOTO\n' + shader.fragmentShader
      }
      material.customProgramCacheKey = () => source.customProgramCacheKey() + ':photo'
      material.dithering = true
      mesh.material = material
    }
    const vertices = mesh.geometry.attributes.position
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld)
      bottom = Math.min(bottom, point.dot(normal))
    }
  })
  const depth = new T.MeshDepthMaterial({ side: T.DoubleSide })
  keep(depth)
  scene.overrideMaterial = depth
  const contact = blockers(renderer, scene, normal, span, keep)
  const key = blockers(renderer, scene, direction, span, keep)
  scene.overrideMaterial = null
  const surface = new T.ShaderMaterial({
    uniforms: {
      keyMap: { value: key.depth }, keyProjection: { value: key.projection },
      contactMap: { value: contact.depth }, contactProjection: { value: contact.projection },
      keyColor: { value: light.key.clone().multiplyScalar(Math.sqrt(light.power)) },
      fillColor: { value: light.fill.clone().multiplyScalar(Math.sqrt(light.bounce)) },
      spread: { value: light.spread }, lightUV: { value: lightUV }, onPaper: { value: !real }, field: { value: field },
      resolution: { value: renderer.getDrawingBufferSize(new T.Vector2()) },
      span: { value: span },
    },
    vertexShader: `
      varying vec2 local;
      varying vec3 keyCoord, contactCoord;
      uniform mat4 keyProjection, contactProjection;
      uniform float span;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        local = position.xy / span;
        keyCoord = (keyProjection * world).xyz;
        contactCoord = (contactProjection * world).xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: surfaceShader,
  })
  keep(surface)
  const geometry = new T.PlaneGeometry(40 * span, 40 * span)
  keep(geometry)
  const plane = new T.Mesh(geometry, surface)
  plane.position.copy(normal).multiplyScalar(bottom - gap - 0.001 * span)
  plane.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), normal)
  scene.add(plane)
}

export function outputSize(aspect: number, edge: number) {
  return {
    width: Math.round(edge * Math.min(1, aspect)),
    height: Math.round(edge * Math.min(1, 1 / aspect)),
  }
}

// Fit each visible silhouette into a row. Align the backs on one plane before
// calculating the contact and directional shadow maps for the whole set.
function arrange(scene: T.Scene, camera: T.PerspectiveCamera, subjects: T.Group[], spin: T.Quaternion, location: ReturnType<typeof locationFor>) {
  const view = camera.quaternion.clone().invert()
  const top = location?.file === 'harbor' ? .24 : location ? .29 : .45
  const row = (top + (location ? .42 : .45)) / subjects.length
  subjects.forEach((subject, i) => {
    const group = subject.clone()
    group.rotation.z = 0
    group.quaternion.premultiply(view).premultiply(spin)
    group.updateMatrixWorld(true)
    const bounds = new T.Box3()
    const point = new T.Vector3()
    group.traverseVisible(mesh => {
      if (!(mesh instanceof T.Mesh)) return
      const vertices = mesh.geometry.attributes.position
      for (let j = 0; j < vertices.count; j++) {
        bounds.expandByPoint(point.fromBufferAttribute(vertices, j).applyMatrix4(mesh.matrixWorld))
      }
    })
    const extent = bounds.getSize(new T.Vector3())
    const scale = Math.min(.86 * camera.aspect / extent.x, .88 * row / extent.y)
    group.scale.setScalar(scale)
    bounds.getCenter(group.position).multiplyScalar(-scale)
    group.position.y += top - (i + .5) * row
    group.position.z = -bounds.min.z * scale
    scene.add(group)
  })
  camera.quaternion.identity()
  camera.position.set(0, 0, 6)
  camera.fov = T.MathUtils.radToDeg(2 * Math.atan(1 / 12))
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return Math.max(1, camera.aspect) * 1.12
}

export function renderPhoto(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, subjects: T.Group[],
  shot: Shot, span: number, edge: number, environment: T.Texture) {
  const originalSize = renderer.getSize(new T.Vector2())
  const ratio = renderer.getPixelRatio()
  const exposure = renderer.toneMappingExposure
  const shadowEnabled = renderer.shadowMap.enabled
  const target = renderer.getRenderTarget()
  const resources: { dispose(): void }[] = []
  const keep: Cleanup = (item) => resources.push(item)
  try {
    // Render at the requested resolution, independent of the preview's CSS size.
    const { width, height } = outputSize(camera.aspect, edge)
    renderer.setDrawingBufferSize(width, height, 1)
    const scene = new T.Scene()
    const { yaw, pitch, roll, lift } = shot.pose
    // Rotate the model about the camera's own axes so the controls read as
    // left/right, up/down and in-plane spin regardless of the editor view.
    const spin = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), T.MathUtils.degToRad(yaw))
    spin.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), T.MathUtils.degToRad(pitch)))
    spin.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), T.MathUtils.degToRad(roll)))
    const location = locationFor(shot.scene)
    if (subjects.length > 1) {
      span = arrange(scene, camera, subjects, spin, location)
    } else {
      const pivot = new T.Group()
      pivot.quaternion.copy(camera.quaternion).multiply(spin).multiply(camera.quaternion.clone().invert())
      pivot.add(subjects[0].clone())
      if (location) pivot.position.set(0, -.045 * camera.position.length(), 0).applyQuaternion(camera.quaternion)
      scene.add(pivot)
    }
    const { rig } = shot
    const real = shot.scene === 'real'
    const preset = lights[shot.scene === 'real' || location ? 0 : shot.scene]
    const neon = shot.scene === 2
    const light = {
      key: new T.Color(rig.color),
      fill: new T.Color(location?.fill ?? preset.fill),
      power: rig.power / 100,
      bounce: rig.fill / 100,
      spread: rig.softness / 100,
    }
    // Measure azimuth clockwise from the top of the table, not the world axes.
    const normal = new T.Vector3(0, 0, 1).applyQuaternion(camera.quaternion)
    if (Math.abs(normal.z) > 0.72) normal.set(0, 0, Math.sign(normal.z))
    const right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).projectOnPlane(normal).normalize()
    const up = new T.Vector3().crossVectors(normal, right)
    const angle = T.MathUtils.degToRad(rig.angle)
    const elevation = T.MathUtils.degToRad(rig.elevation)
    const offset = new T.Vector2(Math.sin(angle), Math.cos(angle)).multiplyScalar(Math.cos(elevation))
    const direction = right
      .multiplyScalar(offset.x)
      .addScaledVector(up, offset.y)
      .addScaledVector(normal, Math.sin(elevation))
    const lightUV = offset.multiplyScalar(.52).addScalar(.5)
    backdrop(renderer, scene, span, normal, direction, light, lightUV, real, !!location, span * lift / 100, keep)
    scene.environment = real ? softboxes(renderer, camera, light, direction, keep) : environment
    scene.environmentIntensity = real ? .84 : .43
    const key = new T.DirectionalLight(light.key, (real ? 1.35 : neon ? 3 : 1.85) * light.power)
    key.position.copy(direction).multiplyScalar(2 * span)
    key.castShadow = true
    key.shadow.mapSize.setScalar(IS_MOBILE_DEVICE ? 1024 : 2048)
    const r = span * 0.63
    Object.assign(key.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.01, far: 4 * span })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.normalBias = span * 0.00055
    key.shadow.bias = -0.00007
    key.shadow.radius = .6 + light.spread * 4
    keep(key.shadow)
    const rim = new T.DirectionalLight(light.fill, (real ? 2.4 : neon ? 3 : 1.2) * light.bounce)
    if (real) rim.position.set(0.3, 0.8, -1).applyQuaternion(camera.quaternion)
    else {
      rim.position.set(4, -1, 1)
      const edgeLight = new T.DirectionalLight(0xe8efff, 2.1 * light.bounce)
      edgeLight.position.set(1, 3, -4)
      scene.add(edgeLight)
    }
    scene.add(key, rim)
    renderer.shadowMap.enabled = true
    renderer.toneMappingExposure = real ? 1.05 : preset.exposure
    renderer.render(scene, camera)
    if (renderer.getContext().isContextLost()) throw Error('WebGL context lost')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    if (location) {
      const image = photos.get(location.url)!
      const scale = Math.max(width / image.width, height / image.height)
      ctx.drawImage(image, (width - image.width * scale) / 2, 0, image.width * scale, image.height * scale)
    } else if (shot.scene !== 'real') poster(ctx, shot.scene, shot.simple)
    ctx.drawImage(renderer.domElement, 0, 0)
    return canvas
  } finally {
    renderer.setRenderTarget(target)
    renderer.shadowMap.enabled = shadowEnabled
    renderer.toneMappingExposure = exposure
    renderer.setDrawingBufferSize(originalSize.x, originalSize.y, ratio)
    for (const resource of resources.reverse()) resource.dispose()
  }
}
