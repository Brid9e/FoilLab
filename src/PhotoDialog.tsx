import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Camera, Check, Download, LoaderCircle, RotateCcw, X } from 'lucide-react'
import type { Studio } from './scene/Studio'
import { lights, defaultRig, defaultPose, preparePoster, type Rig, type Shot } from './scene/photo'
import './photo.css'

type Props = {
  studio: Studio
  name: string
  filename: string
  initial: Shot['scene']
  close: () => void
}

const scenes = [
  ...lights.map(({ name }, id) => ({ id, name })),
  { id: 'real' as const, name: '写实棚拍' },
]
const sliders = [
  ['angle', '主灯方位', 0, 360, '°'],
  ['elevation', '主灯仰角', 15, 90, '°'],
  ['power', '主灯强度', 0, 200, '%'],
  ['fill', '补光强度', 0, 200, '%'],
  ['softness', '柔光程度', 0, 100, '%'],
] as const
const poseSliders = [
  ['yaw', '水平旋转', -180, 180, '°'],
  ['pitch', '俯仰角度', -90, 90, '°'],
  ['roll', '画面旋转', -180, 180, '°'],
  ['lift', '离平面距离', 0, 40, '%'],
] as const
const wrapAngle = (deg: number) => ((deg + 180) % 360 + 360) % 360 - 180
const hexColor = (value: number) => '#' + value.toString(16).padStart(6, '0')
const rigFor = (id: Shot['scene']): Rig =>
  id === 'real'
    ? defaultRig
    : { ...defaultRig, softness: 66, color: hexColor(lights[id].key) }

export function PhotoDialog({ studio, name, filename, initial, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const [shot, setShot] = useState<Shot>({ scene: initial, rig: rigFor(initial), simple: false, pose: defaultPose })
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { scene, rig, simple, pose } = shot
  const [session] = useState(() => studio.photoSession())
  const drag = useRef<{ x: number; y: number } | null>(null)

  function startDrag(e: ReactPointerEvent<HTMLDivElement>) {
    if (saving || e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function moveDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const last = drag.current
    if (!last) return
    const dx = e.clientX - last.x
    const dy = e.clientY - last.y
    drag.current = { x: e.clientX, y: e.clientY }
    setShot((s) => ({
      ...s,
      pose: {
        ...s.pose,
        yaw: wrapAngle(s.pose.yaw + dx * 0.6),
        pitch: Math.max(-90, Math.min(90, s.pose.pitch + dy * 0.6)),
      },
    }))
  }

  function endDrag() {
    drag.current = null
  }

  useEffect(() => { dialog.current?.showModal() }, [])

  useEffect(() => {
    let cancelled = false
    setBusy(true)
    setError('')
    // Coalesce slider changes. Keep the last frame visible while rendering.
    const timer = window.setTimeout(async () => {
      try {
        if (shot.scene !== 'real' && !shot.simple) await preparePoster()
        if (!cancelled) picture.current?.replaceChildren(session.render(shot, true))
      } catch (err) {
        console.error(err)
        if (!cancelled) setError('预览失败，请切换场景或重新打开。')
      } finally {
        if (!cancelled) setBusy(false)
      }
    }, 140)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [shot, session])

  async function save() {
    setSaving(true)
    setError('')
    try {
      await new Promise((resolve) => setTimeout(resolve, 40))
      if (!dialog.current?.open) return
      const canvas = session.render(shot, false)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('PNG encoding failed')
      if (!dialog.current?.open) return
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = filename + '-' + (scene === 'real' ? '写实' : lights[scene].name) + '.png'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (err) {
      console.error(err)
      setError('保存失败，请重试。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      className="shot"
      ref={dialog}
      aria-label="导出图片"
      onClose={close}
      onClick={(e) => { if (e.target === dialog.current) dialog.current.close() }}
    >
      <div>
        <h2>
          <Camera size={19} />
          导出图片
          <button className="tool" title="关闭" onClick={() => dialog.current?.close()}><X size={20} /></button>
        </h2>
        <div className="shot-body">
          <div className="shot-view">
            <div
              className="shot-image"
              ref={picture}
              role="img"
              aria-label={name}
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
            {(busy || saving || error) && (
              <p role="status">
                {!error && <LoaderCircle size={16} className="spin" />}
                {error || (saving ? '正在生成高清图片…' : '渲染中…')}
              </p>
            )}
          </div>
          <fieldset disabled={saving}>
            <h3>选择场景</h3>
            <div className="shot-scenes">
              {scenes.map(({ id, name }) => (
                <button
                  key={id}
                  aria-pressed={scene === id}
                  className={'light' + id}
                  onClick={() => setShot({ ...shot, scene: id, rig: rigFor(id) })}
                >
                  <i />
                  {name}
                  {scene === id && <Check size={13} />}
                </button>
              ))}
            </div>
            {scene !== 'real' && (
              <>
                <h3>背景样式</h3>
                <div className="shot-styles">
                  <button aria-pressed={!simple} onClick={() => setShot({ ...shot, simple: false })}>工坊海报</button>
                  <button aria-pressed={simple} onClick={() => setShot({ ...shot, simple: true })}>简洁渐变</button>
                </div>
              </>
            )}
            <h3>
              {scene === 'real' ? '棚拍布光' : '灯光调节'}
              <button onClick={() => setShot({ ...shot, rig: rigFor(scene) })}>
                <RotateCcw size={13} />重置
              </button>
            </h3>
            <label className="shot-color">
              主灯颜色
              <input
                type="color"
                value={rig.color}
                onChange={(e) => setShot({ ...shot, rig: { ...rig, color: e.target.value } })}
              />
            </label>
            {sliders.map(([key, label, min, max, unit]) => (
              <label className="shot-slider" key={key} title={key === 'angle' ? '0° 为上方，90° 为右侧' : undefined}>
                {label}
                <input
                  type="range"
                  aria-label={label}
                  min={min}
                  max={max}
                  value={rig[key]}
                  style={{ backgroundSize: ((rig[key] - min) * 100) / (max - min) + '% 100%' }}
                  onChange={(e) => setShot({ ...shot, rig: { ...rig, [key]: +e.target.value } })}
                />
                <b>{rig[key]}{unit}</b>
              </label>
            ))}
            <h3>
              枪械姿态
              <button onClick={() => setShot({ ...shot, pose: defaultPose })}>
                <RotateCcw size={13} />重置
              </button>
            </h3>
            <p className="shot-tip">在预览图上拖动可调整水平旋转和俯仰角度。</p>
            {poseSliders.map(([key, label, min, max, unit]) => (
              <label className="shot-slider" key={key}>
                {label}
                <input
                  type="range"
                  aria-label={label}
                  min={min}
                  max={max}
                  value={pose[key]}
                  style={{ backgroundSize: ((pose[key] - min) * 100) / (max - min) + '% 100%' }}
                  onChange={(e) => setShot({ ...shot, pose: { ...pose, [key]: +e.target.value } })}
                />
                <b>{pose[key]}{unit}</b>
              </label>
            ))}
          </fieldset>
        </div>
        <footer>
          <div>
            <strong>{name}</strong>
            <small>{session.width} × {session.height} · PNG</small>
          </div>
          <button className="primary" disabled={busy || saving} onClick={save}>
            <Download size={17} />保存图片
          </button>
        </footer>
      </div>
    </dialog>
  )
}
