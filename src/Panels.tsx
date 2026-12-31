import { blankWeapon, blankArt, kinds, WeaponLibrary, StickerLibrary, useArtResults } from './Library'
import { useRef, useState, useEffect, type ReactNode } from 'react'
import {
  Check,
  Dices,
  Trash2,
  RotateCcw,
  Upload,
  Move,
  ChevronLeft,
  ArrowUpDown,
  ArrowLeftRight,
} from 'lucide-react'
import { guns, artFor, iconFor, wearName, sticker, type Design, type Sticker } from './types'
import { importImage } from './history'

export type Tab = '枪械' | '皮肤' | '贴纸'
export function Rifle() {
  return (
    <svg
      width="22"
      height="21"
      viewBox="0 0 26 26"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
    >
      <g transform="rotate(-35 13 13)">
        <path d="M1 10h5l2-1h9v4H8l-3 2-4 1zM17 10h4v2h-4M21 11h4m-1 0V9M9 13l-1 4h2l1-4m2 0 1 5 3-1-2-4M9 9V7h5v2" />
      </g>
    </svg>
  )
}
type RangeProps = {
  name: string
  value: number
  change: (value: number) => void
  min?: number
  max?: number
  step?: number
  display?: string
  icon?: ReactNode
}
function Range({ name, value, change, min = 0, max = 1, step = 0.01, display, icon }: RangeProps) {
  return (
    <label className="range">
      <span>
        {icon}
        {name}
      </span>
      <b>{display || value}</b>
      <input
        type="range"
        aria-label={name}
        value={value}
        min={min}
        max={max}
        step={step}
        style={{ backgroundSize: ((value - min) * 100) / (max - min) + '% 100%' }}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  )
}
function Template({ seed, set }: { seed: number; set: (n: number) => void }) {
  const [draft, input] = useState('' + seed)
  useEffect(() => input('' + seed), [seed])
  function submit() {
    const x = Math.max(0, Math.min(1000, Math.round(Number(draft) || 0)))
    if (x !== seed) set(x)
    input('' + x)
  }
  return (
    <label className="seed">
      图案模板
      <input
        aria-label="图案模板"
        inputMode="numeric"
        value={draft}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onChange={(e) => input(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onBlur={submit}
      />
      <button title="随机模板" className="tool" onClick={() => set(Math.floor(Math.random() * 1001))}>
        <Dices size={18} />
      </button>
    </label>
  )
}
type Props = {
  d: Design
  tab: Tab
  slot: number | null
  select: (i: number | null) => void
  update: (v: Partial<Design>, key?: string) => void
  add: (id: string) => void
  edit: (v: Partial<Sticker>, key?: string) => void
  remove: () => void
  message: (s: string) => void
  setTab: (t: Tab) => void
}
export function Panels({ d, tab, slot, select, update, add, edit, remove, message, setTab }: Props) {
  const upload = useRef<HTMLInputElement>(null)
  const [weapons, browse] = useState(blankWeapon)
  const [skins, filterSkins] = useState(blankWeapon)
  const [artState, filterArts] = useState(blankArt)
  const results = useArtResults(artState)
  const gun = guns[d.gun],
    skin = gun.skins[d.skin],
    active = d.stickers.find((s) => s.slot === slot)
  function choose(i: number, j: number) {
    const s = guns[i].skins[j]
    const move = d.gun !== i
    if (move || d.skin !== j)
      update({
        gun: i,
        skin: j,
        wear: Math.min(s.floatMax, Math.max(s.floatMin, d.wear)),
        stickers: move ? d.stickers.map((a) => ({ ...a, offset: [0, 0] })) : d.stickers,
      })
    if (tab === '枪械') filterSkins(blankWeapon)
    setTab('皮肤')
  }
  if (tab === '枪械')
    return (
      <div key="weapon" className="panel scroll">
        <WeaponLibrary d={d} skinOnly={false} state={weapons} set={browse} onChoose={choose} />
      </div>
    )
  if (tab === '皮肤')
    return (
      <div className="panel scroll">
        <h2>
          涂装参数{' '}
          <button
            className="subtle"
            onClick={() => update({ wear: Math.min(skin.floatMax, Math.max(skin.floatMin, 0.035)), seed: 661 })}
          >
            <RotateCcw size={14} />
            重置
          </button>
        </h2>
        <div className="params">
          <Template seed={d.seed} set={(seed) => update({ seed })} />
          <Range
            name="磨损度"
            display={wearName(d.wear) + '  ' + d.wear.toFixed(4)}
            value={d.wear}
            step={0.0001}
            min={skin.floatMin}
            max={skin.floatMax}
            change={(wear) => update({ wear }, 'wear')}
          />
        </div>
        <WeaponLibrary d={d} skinOnly state={skins} set={filterSkins} onChoose={choose} />
      </div>
    )
  if (!gun.canSticker)
    return (
      <div className="panel empty">
        <p>当前模型不支持贴纸</p>
        <button onClick={() => setTab('枪械')}>选择枪械</button>
      </div>
    )
  if (active) {
    const art = artFor(active.id)
    const [x, y] = active.offset
    return (
      <div className="panel scroll editor">
        <h2>
          <button className="back" onClick={() => select(null)}>
            <ChevronLeft size={19} />
            贴纸库
          </button>
          <button className="subtle" onClick={() => edit(sticker(active.id, active.slot))}>
            <RotateCcw size={14} />
            重置
          </button>
        </h2>
        <div className="current">
          <img src={iconFor(active.id)} alt="" />
          <div>
            <strong>{art?.cn || '自定义贴纸'}</strong>
            <p>
              {kinds[art?.kind || 'paper']} · 贴纸位 0{active.slot + 1}
            </p>
          </div>
          <button className="tool danger" title="删除贴纸" onClick={remove}>
            <Trash2 size={18} />
          </button>
        </div>
        <p className="tip">
          <Move size={15} />
          按住枪身上的贴纸即可拖动
        </p>
        <Range
          name="尺寸"
          value={active.scale ?? 1}
          min={0.25}
          max={2}
          display={Math.round((active.scale ?? 1) * 100) + '%'}
          change={(scale) => edit({ scale }, 'scale')}
        />
        <Range
          name="旋转"
          value={active.rotation}
          min={-180}
          max={180}
          step={1}
          display={active.rotation + '°'}
          change={(rotation) => edit({ rotation }, 'rotation')}
        />
        <Range
          name="刮损"
          value={active.wear}
          display={Math.round(active.wear * 100) + '%'}
          change={(wear) => edit({ wear }, 'scrape')}
        />
        <Range
          name="水平位置"
          icon={<ArrowLeftRight size={15} />}
          min={-0.3}
          max={0.3}
          step={0.0001}
          value={x}
          display={(x * 100).toFixed(2)}
          change={(v) => edit({ offset: [v, y] }, 'x')}
        />
        <Range
          name="垂直位置"
          icon={<ArrowUpDown size={15} />}
          min={-0.15}
          max={0.15}
          step={0.0001}
          value={y}
          display={(y * 100).toFixed(2)}
          change={(v) => edit({ offset: [x, v] }, 'y')}
        />
        <button className="primary full" onClick={() => select(null)}>
          <Check size={16} />
          完成编辑
        </button>
      </div>
    )
  }
  return (
    <div className="panel library">
      <h2>
        {slot === null ? '贴纸库' : '选择贴纸'}
        <small>{results.filtered.length.toLocaleString()}</small>
        <button className="subtle upload" onClick={() => upload.current?.click()}>
          <Upload size={15} />
          导入贴纸
        </button>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          ref={upload}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            try {
              add(await importImage(file))
            } catch {
              message('请选择 12 MB 以内的 PNG、JPG 或 WebP 图片')
            }
          }}
        />
      </h2>
      <StickerLibrary d={d} add={add} results={results} state={artState} set={filterArts} />
    </div>
  )
}
