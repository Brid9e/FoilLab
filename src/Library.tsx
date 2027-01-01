import { useState, useRef, useEffect, useMemo, type ReactNode } from 'react'
import {
  Box,
  ChevronDown,
  Check,
  Search,
  X,
  Trophy,
  Layers3,
  ScanLine,
  SlidersHorizontal,
  PackageOpen,
} from 'lucide-react'
import { sources, guns, arts, preview, sourceIcon, type Art, type Design, type Skin } from './types'
export const kinds: Record<string, string> = {
  holo: '全息',
  foil: '闪亮',
  gold: '金色',
  glitter: '闪耀',
  paper: '普通',
  lenticular: '透镜',
  embroidered: '刺绣',
}
const byId = new Map(sources.map((s) => [s.id, s]))
const norm = (v: string) =>
  v
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s|·。·_★()（）\-]/g, '')
const describe = (item: Skin | Art) => item.sourceIds.map((id) => byId.get(id)?.label).join(' / ')
const words = (item: Skin | Art) =>
  item.sourceIds
    .map((id) => {
      const s = byId.get(id)
      return [s?.name, s?.label, s?.english].join(' ')
    })
    .join(' ')
const artText = arts.map((a) => norm([a.cn, a.name, kinds[a.kind], a.major, a.id, words(a)].join(' ')))
const weapons = guns.map((gun, i) => ({
  gun,
  i,
  entries: gun.skins.map((s, j) => ({
    gun,
    i,
    s,
    j,
    text: norm([gun.name, gun.cn, s.name, s.cn, s.kit, s.paintIndex, words(s)].join(' ')),
  })),
}))
type Option = {
  id: string
  label: string
  group: string
  count: number
  search: string
  icon?: string
  examples?: string[]
}
function sourceOptions(items: { sourceIds: string[] }[]) {
  const counts = new Map<string, number>()
  for (const item of items) for (const id of item.sourceIds) counts.set(id, (counts.get(id) || 0) + 1)
  return sources
    .filter((s) => counts.has(s.id))
    .map((s) => ({
      id: s.id,
      group: s.group,
      label: s.label,
      count: counts.get(s.id)!,
      search: norm(s.label + s.name + s.english),
      icon: s.group === '其他' ? undefined : sourceIcon(s.id),
    }))
}
const events = new Map<string, Art[]>()
for (const a of arts) {
  const k = a.major || '非 Major'
  if (!events.has(k)) events.set(k, [])
  events.get(k)!.push(a)
}
const majors: Option[] = [...events]
  .sort((a, b) => b[0].localeCompare(a[0]))
  .map(([id, list]) => ({
    id,
    label: id,
    count: list.length,
    group: id === '非 Major' ? '其他' : 'Major 赛事',
    search: norm(id + ' ' + list[0].name.split('|').at(-1)),
    examples: list.slice(0, 3).map(preview),
  }))
const types = [...new Set(guns.map((g) => g.type))]
const grouped = (values: Option[]) => {
  const map = new Map<string, Option[]>()
  for (const item of values) {
    if (!map.has(item.group)) map.set(item.group, [])
    map.get(item.group)!.push(item)
  }
  return [...map].sort(([a], [b]) => Number(a === '其他') - Number(b === '其他'))
}
export function Query({ value, set, hint }: { value: string; set: (v: string) => void; hint: string }) {
  return (
    <label className="search">
      <Search size={16} />
      <input aria-label={hint} placeholder={hint} value={value} onChange={(e) => set(e.target.value)} />
      {value && (
        <button title="清空搜索" onClick={() => set('')}>
          <X size={16} />
        </button>
      )}
    </label>
  )
}
function Reset({ onClick }: { onClick: () => void }) {
  return (
    <button className="reset-query" title="重置筛选" onClick={onClick}>
      重置
    </button>
  )
}
function Empty({ reset }: { reset: () => void }) {
  return (
    <div className="empty">
      <ScanLine size={26} />
      <p>未找到匹配的饰品</p>
      <button onClick={reset}>清空筛选</button>
    </div>
  )
}
function Selected() {
  return (
    <i className="selected">
      <Check size={12} />
    </i>
  )
}
function Picker({
  mode,
  value,
  set,
  options,
}: {
  mode: '武器箱' | '胶囊' | 'Major'
  value: string
  set: (id: string) => void
  options: Option[]
}) {
  const [q, search] = useState(''),
    [open, toggle] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  const current = options.find((o) => o.id === value)
  const title = mode === '武器箱' ? '武器箱与收藏品' : mode === '胶囊' ? '贴纸胶囊与收藏品' : 'Major 赛事'
  const placeholder = mode === '武器箱' ? '全部武器箱与收藏品' : '全部' + (mode === 'Major' ? ' Major' : '胶囊')
  const Icon = mode === '武器箱' ? Box : mode === 'Major' ? Trophy : Layers3
  useEffect(() => {
    if (open) ref.current?.showModal()
  }, [open])
  const filtered = options.filter((o) => o.search.includes(norm(q)))
  function choose(id: string) {
    set(id)
    ref.current?.close()
  }
  return (
    <div className={'picker' + (current ? ' picked' : '')}>
      <button
        className="pick-trigger"
        aria-label={title}
        aria-haspopup="dialog"
        title={current?.label || title}
        onClick={() => {
          search('')
          toggle(true)
        }}
      >
        <Icon size={15} />
        <span>{current?.label || placeholder}</span>
        {!current && <ChevronDown size={14} />}
      </button>
      {current && (
        <button className="unpick" title={'清除' + mode + '筛选'} onClick={() => set('')}>
          <X size={14} />
        </button>
      )}
      {open && (
        <dialog
          ref={ref}
          aria-label={title}
          className="picker-modal"
          onClose={() => toggle(false)}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            if (e.target === ref.current) ref.current.close()
          }}
        >
          <div className="pick-body">
            <div className="pick-title">
              <Icon size={19} />
              <strong>{title}</strong>
              <small>{filtered.length}</small>
              <button className="tool" title="关闭" onClick={() => ref.current?.close()}>
                <X size={18} />
              </button>
            </div>
            <div className="pick-search">
              <Query value={q} set={search} hint={'搜索' + title + '…'} />
              <button onClick={() => choose('')}>查看全部</button>
            </div>
            <div className="pick-scroll scroll" key={q}>
              {grouped(filtered).map(([group, list]) => (
                <section key={group}>
                  <h3>
                    {group}
                    <small>{list.length}</small>
                  </h3>
                  <div className="pick-grid">
                    {list.map((o) => (
                      <button
                        className={'tile source-tile' + (o.id === value ? ' chosen' : '')}
                        title={o.label}
                        aria-pressed={o.id === value}
                        key={o.id}
                        onClick={() => choose(o.id)}
                      >
                        <div className="source-art">
                          {o.examples ? (
                            o.examples.map((src) => <img key={src} loading="lazy" src={src} alt="" />)
                          ) : o.icon ? (
                            <img
                              loading="lazy"
                              src={o.icon}
                              alt=""
                              onError={(e) => {
                                e.currentTarget.hidden = true
                              }}
                            />
                          ) : (
                            <PackageOpen size={30} />
                          )}
                        </div>
                        <span>{o.label}</span>
                        <small>{o.count} 款</small>
                        {o.id === value && <Selected />}
                      </button>
                    ))}
                  </div>
                </section>
              ))}
              {!filtered.length && <Empty reset={() => search('')} />}
            </div>
          </div>
        </dialog>
      )}
    </div>
  )
}
function Paged<T>({
  items,
  render,
  cls,
  reset,
}: {
  items: T[]
  render: (x: T) => ReactNode
  cls: string
  reset: () => void
}) {
  const [limit, more] = useState(24)
  const end = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!end.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) more((n) => n + 24)
      },
      { rootMargin: '90px' },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [limit, items.length])
  if (!items.length) return <Empty reset={reset} />
  return (
    <>
      <div className={cls}>{items.slice(0, limit).map(render)}</div>
      {limit < items.length && (
        <button className="load-more" ref={end} onClick={() => more((n) => n + 24)}>
          加载更多 · {limit} / {items.length}
        </button>
      )}
    </>
  )
}
export type WeaponSearch = { type: string; source: string; q: string }
export const blankWeapon = { type: '', source: '', q: '' }
export function WeaponLibrary({
  d,
  skinOnly,
  onChoose,
  state,
  set,
}: {
  d: Design
  skinOnly: boolean
  onChoose: (i: number, j: number) => void
  state: WeaponSearch
  set: (s: WeaponSearch) => void
}) {
  const [photo, setPhoto] = useState<Skin | null>(null)
  const photoDialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (photo) photoDialog.current?.showModal()
  }, [photo])
  const { q, type, source } = state
  const rows = weapons.filter((w) => (skinOnly ? w.i === d.gun : !type || type === w.gun.type))
  const all = rows.flatMap((w) => w.entries)
  const options = sourceOptions(all.map((e) => e.s))
  const active = options.some((o) => o.id === source) ? source : ''
  const reset = () => set(blankWeapon)
  const terms = q.trim().split(/\s+/).map(norm)
  const term = terms.join(' ')
  const cards = all.filter(
    (e) => (!active || e.s.sourceIds.includes(active)) && terms.every((t) => e.text.includes(t)),
  )
  const showSkins = skinOnly || !!active || !!term
  const count = showSkins ? cards.length : rows.length
  const filters = [type, active, term, skinOnly ? d.gun : 'all'].join(':')
  return (
    <div className="weapon-library">
      {photo && (
        <dialog
          className="picker-modal photo"
          ref={photoDialog}
          onClose={() => setPhoto(null)}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={() => photoDialog.current?.close()}
        >
          <button className="tool" title="关闭">
            <X size={18} />
          </button>
          <img src={preview(photo)} alt={photo.cn} />
          <h2>{photo.cn}</h2>
          <p>该皮肤暂缺 3D 材质，仅提供图片预览。</p>
        </dialog>
      )}
      <h2>
        {skinOnly ? '皮肤库' : showSkins ? '匹配皮肤' : '选择枪械'}
        <small>{count}</small>
        {(type || q || active) && <Reset onClick={reset} />}
      </h2>
      <Query
        value={q}
        set={(q) => set({ ...state, q })}
        hint={skinOnly ? '搜索皮肤、编号…' : '搜索枪械、皮肤、武器箱…'}
      />
      {!skinOnly && (
        <div className="filters weapon-types" aria-label="枪械类型">
          {['', ...types].map((t) => (
            <button
              key={t}
              className={type === t ? 'on' : ''}
              aria-pressed={type === t}
              onClick={() =>
                set({
                  ...state,
                  type: t,
                  source: weapons.some(
                    (w) => (!t || w.gun.type === t) && w.gun.skins.some((s) => s.sourceIds.includes(source)),
                  )
                    ? source
                    : '',
                })
              }
            >
              {t || '全部'}
            </button>
          ))}
        </div>
      )}
      <Picker mode="武器箱" value={active} set={(source) => set({ ...state, source })} options={options} />
      {showSkins ? (
        <Paged
          key={filters}
          cls="skin-grid"
          items={cards}
          reset={reset}
          render={({ s, i, j, gun }) => (
            <button
              key={gun.id + s.kit}
              className={'tile skin ' + s.rarity + (d.gun === i && j === d.skin ? ' chosen' : '')}
              title={[gun.name, s.name, '#' + s.paintIndex, describe(s)].join(' · ')}
              onClick={() => (s.previewOnly ? setPhoto(s) : onChoose(i, j))}
            >
              <img loading="lazy" alt="" src={preview(s)} />
              {!skinOnly && <small>{gun.name}</small>}
              <span>{s.cn}</span>
              {s.previewOnly && <small>仅图片</small>}
              {d.gun === i && j === d.skin && <Selected />}
            </button>
          )}
        />
      ) : (
        <Paged
          key={filters}
          cls="gun-list"
          items={rows}
          reset={reset}
          render={({ gun: g, i }) => (
            <button
              className={'tile gun' + (d.gun === i ? ' chosen' : '')}
              key={g.id}
              onClick={() => onChoose(i, d.gun === i ? d.skin : 0)}
            >
              <img loading="lazy" src={preview(g.skins[i === d.gun ? d.skin : 0])} alt="" />
              <div>
                <strong>{g.name}</strong>
                <p>
                  {g.type} · {g.skins.length} 款皮肤
                </p>
              </div>
              {i === d.gun && <Selected />}
            </button>
          )}
        />
      )}
    </div>
  )
}
export type ArtSearch = { major: string; capsule: string; kind: string; q: string }
export const blankArt = { major: '', capsule: '', kind: '', q: '' }
export function useArtResults({ major, capsule, kind, q }: ArtSearch) {
  const sources = useMemo(() => sourceOptions(major ? (events.get(major) ?? []) : arts), [major])
  const filtered = useMemo(() => {
    // Some holographic stickers also have "lenticular" in their internal ID.
    const terms = q.trim().split(/\s+/).map(norm).map((t) =>
      t === 'lenticular' || t === '光栅' ? kinds.lenticular : t,
    )
    return arts.filter(
      (a, i) =>
        (!major || major === (a.major || '非 Major')) &&
        (!kind || kind === a.kind) &&
        (!capsule || a.sourceIds.includes(capsule)) &&
        terms.every((t) => artText[i].includes(t)),
    )
  }, [major, capsule, kind, q])
  return { filtered, sources }
}
export function StickerLibrary({
  state,
  set,
  results,
  d,
  add,
}: {
  state: ArtSearch
  set: (s: ArtSearch) => void
  results: ReturnType<typeof useArtResults>
  d: Design
  add: (id: string) => void
}) {
  const { q, major, capsule, kind } = state
  const reset = () => set(blankArt)
  const key = JSON.stringify(state)
  return (
    <>
      <Query value={q} set={(q) => set({ ...state, q })} hint="搜索贴纸、战队、赛事…" />
      <div className="art-selectors">
        <Picker
          mode="Major"
          value={major}
          set={(major) =>
            set({
              ...state,
              major,
              capsule: !major || events.get(major)?.some((a) => a.sourceIds.includes(capsule)) ? capsule : '',
            })
          }
          options={majors}
        />
        <Picker
          mode="胶囊"
          value={capsule}
          set={(capsule) => set({ ...state, capsule })}
          options={results.sources}
        />
      </div>
      <div className="filters materials">
        <div className="kind-row">
          {['', ...Object.keys(kinds)].map((k) => (
            <button
              key={k}
              aria-pressed={k === kind}
              className={k === kind ? 'on' : ''}
              onClick={() => set({ ...state, kind: k })}
            >
              {kinds[k] || '全部'}
            </button>
          ))}
        </div>
        {(q || kind || major || capsule) && (
          <button aria-label="重置贴纸筛选" title="重置贴纸筛选" onClick={reset} className="clear-all">
            <SlidersHorizontal size={13} />
            重置
          </button>
        )}
      </div>
      <div className="scroll art-scroll" key={key}>
        <Paged
          items={results.filtered}
          cls="art-grid"
          reset={reset}
          render={(a) => {
            const count = d.stickers.filter((s) => s.id === a.id).length
            return (
              <button
                key={a.id}
                className="tile art"
                title={a.name + ' · ' + describe(a)}
                onClick={() => add(a.id)}
              >
                <img loading="lazy" draggable={false} alt="" src={preview(a)} />
                <span>{a.cn}</span>
                <small className={a.kind}>
                  {kinds[a.kind]}
                  {a.major ? ' · ' + a.major.slice(0, 4) : ''}
                </small>
                {count > 0 && <i className="inuse">{count > 1 ? count : <Check size={11} />}</i>}
              </button>
            )
          }}
        />
      </div>
    </>
  )
}
