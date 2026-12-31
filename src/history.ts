import { useReducer } from 'react'
import { guns, initial, type Design } from './types'

type History = { past: Design[]; now: Design; future: Design[]; key?: string; time?: number }
type Action =
  'undo' | 'redo' | { patch: Partial<Design> | ((state: Design) => Partial<Design>); key?: string; time: number }

function reduce(h: History, action: Action): History {
  if (action === 'undo') {
    if (!h.past.length) return h
    return { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future] }
  }
  if (action === 'redo') {
    if (!h.future.length) return h
    return { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) }
  }
  const { key, time, patch } = action
  const partial = typeof patch === 'function' ? patch(h.now) : patch
  const merge = key && h.key === key && time - (h.time ?? 0) < 600
  return {
    past: merge ? h.past : [...h.past.slice(-39), h.now],
    now: { ...h.now, ...partial },
    future: [],
    key,
    time,
  }
}

export function useDesign() {
  const [h, dispatch] = useReducer(reduce, { past: [], now: initial, future: [] })
  function change(patch: Partial<Design> | ((d: Design) => Partial<Design>), key?: string) {
    dispatch({ patch, key, time: performance.now() })
  }
  return {
    d: h.now,
    change,
    back: () => dispatch('undo'),
    forward: () => dispatch('redo'),
    canBack: !!h.past.length,
    canForward: !!h.future.length,
  }
}
export interface Saved {
  id: number
  title: string
  image: string
  d: Design
  weaponId?: string
  paintIndex?: number
}
export const storeKey = 'foillab:designs:v1'
export function loadSaved(): Saved[] {
  try {
    const saved: Saved[] = JSON.parse(localStorage.getItem(storeKey) || '[]')
    return saved.map((entry) => {
      if (!entry.weaponId) return entry
      const gun = guns.findIndex((g) => g.id === entry.weaponId)
      const skin = guns[gun]?.skins.findIndex((s) => s.paintIndex === entry.paintIndex) ?? -1
      return { ...entry, d: { ...entry.d, gun, skin } }
    })
  } catch {
    return []
  }
}
export async function importImage(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) throw Error()
  const bmp = await createImageBitmap(file)
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const ctx = c.getContext('2d')!
  const ratio = 512 / Math.max(bmp.width, bmp.height)
  const w = bmp.width * ratio,
    h = bmp.height * ratio
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, (512 - w) / 2, (512 - h) / 2, w, h)
  bmp.close()
  return c.toDataURL()
}
