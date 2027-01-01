import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import * as T from 'three'
import type { Studio } from './scene/Studio'

type Axis = 'x' | 'y' | 'z'

const axes: { id: Axis; color: string; dir: T.Vector3 }[] = [
  { id: 'x', color: '#ff5d55', dir: new T.Vector3(1, 0, 0) },
  { id: 'y', color: '#54c97c', dir: new T.Vector3(0, 1, 0) },
  { id: 'z', color: '#4f9dff', dir: new T.Vector3(0, 0, 1) },
]
const CENTER = 50
const RADIUS = 34

export function OrientationBall({ studio }: { studio: Studio }) {
  const [quat, setQuat] = useState(() => studio.viewQuaternion())
  const drag = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => studio.observeView(setQuat), [studio])

  const inverse = quat.clone().invert()
  const handles = axes
    .flatMap((axis) => {
      const v = axis.dir.clone().applyQuaternion(inverse)
      const x = v.x * RADIUS
      const y = -v.y * RADIUS
      return [
        { key: axis.id + '-n', axis, sign: -1 as const, x: CENTER - x, y: CENTER - y, depth: -v.z, ox: -x, oy: -y },
        { key: axis.id + '-p', axis, sign: 1 as const, x: CENTER + x, y: CENTER + y, depth: v.z, ox: x, oy: y },
      ]
    })
    .sort((a, b) => a.depth - b.depth)

  function down(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: ReactPointerEvent<SVGSVGElement>) {
    const last = drag.current
    if (!last) return
    const dx = e.clientX - last.x
    const dy = e.clientY - last.y
    if (!dx && !dy) return
    drag.current = { x: e.clientX, y: e.clientY }
    if (e.shiftKey) studio.rotateView(0, 0, dx * 0.6)
    else studio.rotateView(dx * 0.6, dy * 0.6)
  }
  function up(e: ReactPointerEvent<SVGSVGElement>) {
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  return (
    <div className="ball" title="拖动自由旋转视角 · 点击 X/Y/Z 轴切换方向 · Shift 拖动滚转">
      <svg
        viewBox="0 0 100 100"
        role="img"
        aria-label="视角方向球：拖动自由旋转，点击坐标轴切换视角"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <circle className="ball-face" cx={CENTER} cy={CENTER} r="46" />
        <circle className="ball-core" cx={CENTER} cy={CENTER} r="2" />
        {handles.map((h) => {
          const near = (h.depth + 1) / 2
          return (
            <g
              key={h.key}
              className={'ball-axis' + (h.sign < 0 ? ' back' : '')}
              style={{ opacity: 0.35 + near * 0.65 }}
              onPointerDown={(e) => {
                e.stopPropagation()
                studio.snapView(h.axis.id, h.sign)
              }}
            >
              <line
                x1={CENTER}
                y1={CENTER}
                x2={CENTER + h.ox}
                y2={CENTER + h.oy}
                stroke={h.axis.color}
                strokeWidth={h.sign > 0 ? 2.4 : 1.6}
                strokeLinecap="round"
              />
              {h.sign > 0 ? (
                <>
                  <circle cx={h.x} cy={h.y} r="7.5" fill={h.axis.color} />
                  <text
                    x={h.x}
                    y={h.y + 0.5}
                    fill="#fff"
                    fontSize="8.5"
                    fontWeight="700"
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {h.axis.id.toUpperCase()}
                  </text>
                </>
              ) : (
                <circle cx={h.x} cy={h.y} r="3.6" fill={h.axis.color} />
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
