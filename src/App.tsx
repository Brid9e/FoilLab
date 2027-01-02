import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import {
  Undo2,
  Redo2,
  Plus,
  Minus,
  Sun,
  SunMedium,
  Zap,
  Maximize,
  Minimize,
  Bookmark,
  Download,
  Camera,
  ArrowUpRight,
  FolderClosed,
  CircleHelp,
  Check,
  X,
  Trash2,
  Mouse,
  Rotate3D,
  RotateCcw,
  Shuffle,
  LoaderCircle,
  ChevronDown,
  Hand,
  MousePointer2,
  Image as Picture,
} from 'lucide-react'
import { Studio, type Status } from './scene/Studio'
import { lights, posterStyle, type Shot } from './scene/photo'
import { guns, iconFor, wearName, sticker, artFor, preview, type Sticker } from './types'
import { loadSaved, storeKey, useDesign, type Saved } from './history'
import { Panels, type Tab } from './Panels'
import { PhotoDialog } from './PhotoDialog'
import { OrientationBall } from './OrientationBall'

const tabs: Tab[] = ['枪械', '皮肤', '贴纸']
const slotIds = [0, 1, 2, 3, 4]
const category: Record<string, string> = {
  步枪: 'RIFLE',
  手枪: 'PISTOL',
  手套: 'GLOVES',
  狙击步枪: 'SNIPER RIFLE',
  匕首: 'KNIFE',
  冲锋枪: 'SMG',
  机枪: 'MACHINE GUN',
  霰弹枪: 'SHOTGUN',
  装备: 'EQUIPMENT',
}
type Modal = 'help' | 'saved' | 'save' | null

const lightIcons = [SunMedium, Sun, Zap]
function LightPicker({ light, choose }: { light: number; choose: (n: number) => void }) {
  const menu = useRef<HTMLDetailsElement>(null)
  const Icon = lightIcons[light]
  useEffect(() => {
    function dismiss(e: PointerEvent) {
      const el = menu.current
      if (el?.open && !el.contains(e.target as Node)) el.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])
  function close() {
    if (!menu.current) return
    menu.current.open = false
    menu.current.querySelector('summary')?.focus({ preventScroll: true })
  }
  return (
    <details
      ref={menu}
      className="light-picker"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && menu.current?.open) {
          e.stopPropagation()
          close()
        }
      }}
    >
      <summary className="tool" title={'切换灯光 · ' + lights[light].name}>
        <Icon />{lights[light].name}<ChevronDown />
      </summary>
      <div className="light-options">
        {lights.map(({ name, disc }, i) => (
          <button key={name} aria-pressed={light === i} onClick={() => { choose(i); close() }}>
            <i style={{ backgroundColor: disc }} />{name}{light === i && <Check size={15} />}
          </button>
        ))}
      </div>
    </details>
  )
}

export function App() {
  const { d, change, back, forward, canBack, canForward } = useDesign()
  const [tab, setTab] = useState<Tab>('贴纸')
  const [slot, select] = useState<number | null>(null)
  const [status, report] = useState<Status>('loading')
  const [modal, open] = useState<Modal>(null)
  const [photo, showPhoto] = useState<Shot['scene'] | null>(null)
  const [saved, setSaved] = useState(loadSaved)
  const [title, rename] = useState('')
  const [expanded, expand] = useState(false)
  const [light, lightTo] = useState(0)
  const [toast, notify] = useState('')
  const timer = useRef(0)
  const scene = useRef<Studio | null>(null)
  const mount = useRef<HTMLDivElement>(null)
  const latest = useRef(d)
  const gun = guns[d.gun],
    skin = gun.skins[d.skin]
  const name = gun.name + ' · ' + skin.cn
  const ready = status === 'ready'

  function message(text: string) {
    clearTimeout(timer.current)
    notify(text)
    timer.current = window.setTimeout(() => notify(''), 2400)
  }
  function go(t: Tab, s: number | null = null) {
    expand(false)
    setTab(t)
    select(s)
  }
  function add(id: string) {
    if (!gun.canSticker) return
    const free = slotIds.find((i) => !d.stickers.some((s) => s.slot === i))
    const target = slot ?? free
    if (target === undefined) {
      message('贴纸已满，请先移除一张')
      return
    }
    const next = sticker(id, target)
    change({ stickers: [...d.stickers.filter((s) => s.slot !== target), next] })
    go('贴纸', target)
  }
  function edit(v: Partial<Sticker>, key?: string) {
    change(
      { stickers: d.stickers.map((s) => (s.slot === slot ? { ...s, ...v } : s)) },
      key ? slot + key : undefined,
    )
  }
  function remove(target: number) {
    change({ stickers: d.stickers.filter((s) => s.slot !== target) })
    if (target === slot) select(null)
  }
  function history(fn: () => void) {
    select(null)
    fn()
  }
  useLayoutEffect(() => {
    latest.current = d
  }, [d])
  useEffect(() => {
    try {
      const viewer = new Studio(
        mount.current!,
        {
          onStickerPick: (i) => {
            setTab('贴纸')
            select(latest.current.stickers[i]?.slot ?? null)
          },
          onStickerMove: (i, offset) =>
            change(
              (prev) => ({ stickers: prev.stickers.map((s, index) => (i === index ? { ...s, offset } : s)) }),
              'drag' + i,
            ),
          onCharmMove: () => {},
        },
        report,
      )
      scene.current = viewer
      return () => {
        clearTimeout(timer.current)
        viewer.dispose()
        scene.current = null
      }
    } catch (err) {
      console.error(err)
      report('failed')
    }
  }, [])
  useEffect(() => {
    void scene.current?.sync(d)
  }, [d])
  useEffect(() => {
    scene.current?.light(light)
  }, [light])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') {
        if (modal) open(null)
        else if (expanded) expand(false)
        else select(null)
      }
      if (e.target instanceof HTMLInputElement || modal) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        history(e.shiftKey ? forward : back)
      }
      if (slot !== null && (e.key === 'Backspace' || e.key === 'Delete') && d.stickers.some((s) => s.slot === slot)) {
        remove(slot)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function persist(list: Saved[]) {
    try {
      localStorage.setItem(storeKey, JSON.stringify(list))
      setSaved(list)
      return true
    } catch {
      message('本地存储空间不足，请先清理旧方案')
      return false
    }
  }
  function save() {
    if (!scene.current || !ready) return
    const image = scene.current.capture(360).toDataURL('image/webp', 0.85)
    if (
      persist([
        { id: Date.now(), title: title.trim() || name, image, d, weaponId: gun.id, paintIndex: skin.paintIndex },
        ...saved,
      ])
    ) {
      open(null)
      message('已保存到「我的方案」')
    }
  }
  return (
    <div className={'app light' + light + (expanded ? ' expanded' : '')} style={posterStyle(light)}>
      <header>
        <div className="logo">
          <b>FoilLab</b>
        </div>
        <nav aria-label="工作区">
          <button
            className={modal === 'saved' ? '' : 'active'}
            aria-current={modal === 'saved' ? undefined : 'page'}
            onClick={() => {
              open(null)
              go('贴纸')
              scene.current?.reset()
            }}
          >
            创作工坊
          </button>
          <button title="我的方案" aria-haspopup="dialog" className={modal === 'saved' ? 'active' : ''} onClick={() => open('saved')}>
            <FolderClosed />
            我的方案
          </button>
        </nav>
        <div className="actions">
          <button className="tool help" title="使用帮助" onClick={() => open('help')}>
            <CircleHelp />
          </button>
          <div className="group">
            <button className="tool" title="撤销 ⌘Z" disabled={!canBack} onClick={() => history(back)}>
              <Undo2 />
            </button>
            <button className="tool" title="重做 ⇧⌘Z" disabled={!canForward} onClick={() => history(forward)}>
              <Redo2 />
            </button>
          </div>
          <button
            className="secondary"
            title="保存方案"
            disabled={!ready}
            onClick={() => {
              rename(name)
              open('save')
            }}
          >
            <Bookmark />
            <span>保存方案</span>
          </button>
          <button className="primary" title="导出图片" disabled={!ready} onClick={() => showPhoto(light)}>
            <Download />
            <span>导出图片</span>
          </button>
        </div>
      </header>
      <main>
        <section className="stage" data-ready={status} aria-label="模型预览">
          <div className="viewport">
            <div className="model" ref={mount} />
            {status === 'updating' && (
              <div className="working">
                <LoaderCircle className="spin" size={17} />
                应用贴纸
              </div>
            )}
            {(status === 'loading' || status === 'failed') && (
              <div className="splash">
                <img src={preview(skin)} alt="" />
                {status === 'loading' ? (
                  <span>
                    <LoaderCircle className="spin" size={16} />
                    加载 3D 材质
                  </span>
                ) : (
                  <div>
                    <p>3D 载入失败，请检查网络和 WebGL 2 支持</p>
                    <button
                      className="secondary"
                      onClick={() => (scene.current ? scene.current.sync(d) : location.reload())}
                    >
                      重试
                    </button>
                  </div>
                )}
              </div>
            )}
            <div className="headline">
              <div className="category">
                <i />
                {gun.type}
                <span>{category[gun.type]}</span>
              </div>
              <button
                className={'name' + (gun.name.length > 8 || skin.cn.length > 8 ? ' long-name' : '')}
                onClick={() => go('皮肤')}
                title={name + ' · 更换皮肤'}
              >
                <strong>{gun.name}</strong>
                <span className="finish">
                  <span>{skin.cn}<ArrowUpRight size={18} /></span>
                  <small>{skin.name}</small>
                </span>
              </button>
              <div className="metadata">
                <button onClick={() => go('皮肤')}>
                  {wearName(d.wear)}
                  <b>{d.wear.toFixed(4)}</b>
                </button>
                <span />
                <button title="设置模板" onClick={() => go('皮肤')}>
                  模板 <b>#{d.seed}</b>
                </button>
                <button
                  title="随机模板"
                  className="random"
                  onClick={() => change({ seed: Math.floor(Math.random() * 1001) })}
                >
                  <Shuffle size={15} />
                </button>
              </div>
            </div>
            <div className="view-tools">
              <LightPicker light={light} choose={lightTo} />
              <button
                className="tool shoot"
                title="写实截图"
                aria-label="写实截图"
                disabled={!ready}
                onClick={() => showPhoto('real')}
              >
                <Camera />
                <span>写实截图</span>
              </button>
            </div>
            <div className="foot">
              <span><Rotate3D />拖动旋转</span>
              <span><Mouse />滚轮缩放</span>
              {gun.canSticker && <span><Hand />拖动贴纸</span>}
            </div>
            <div className="zoom" role="group" aria-label="视角控制">
              <button title="缩小" onClick={() => scene.current?.zoom(1.18)}><Minus /></button>
              <button title="放大" onClick={() => scene.current?.zoom(1 / 1.18)}><Plus /></button>
              <i />
              <button title="重置视角" aria-label="重置视角" onClick={() => scene.current?.reset()}>
                <RotateCcw />
              </button>
              <button title={expanded ? '退出全屏' : '全屏预览'} aria-label={expanded ? '退出全屏' : '全屏预览'} onClick={() => expand(!expanded)}>
                {expanded ? <Minimize /> : <Maximize />}
              </button>
            </div>
            {scene.current && <OrientationBall studio={scene.current} />}
          </div>
          <div className="bottom" hidden={!gun.canSticker}>
            <div className="slots">
              <div className="slot-title">
                已应用贴纸
                <b>
                  0{d.stickers.length}
                  <em> / 05</em>
                </b>
              </div>
              <div className="rack">
                {slotIds.map((i) => {
                  const s = d.stickers.find((a) => a.slot === i)
                  const stickerName = s ? artFor(s.id)?.cn || '自定义贴纸' : ''
                  const label = s ? '编辑' + stickerName : '添加贴纸 ' + (i + 1)
                  return (
                    <div className="slot-wrap" key={i}>
                      <button
                        className={s ? 'slot' : 'slot free'}
                        title={label}
                        aria-label={label}
                        aria-pressed={slot === i && tab === '贴纸'}
                        onClick={() => go('贴纸', slot === i ? null : i)}
                      >
                        <small>0{i + 1}</small>
                        {s ? <img src={iconFor(s.id)} alt="" /> : <Plus size={21} />}
                      </button>
                      {s && (
                        <button
                          className="slot-remove"
                          title="删除贴纸"
                          aria-label={`删除贴纸 ${i + 1} · ${stickerName}`}
                          onClick={() => remove(i)}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              <button
                className="clear-stickers"
                title="清空贴纸"
                disabled={!d.stickers.length}
                onClick={() => {
                  change({ stickers: [] })
                  select(null)
                }}
              >
                <Trash2 size={15} />
                清空
              </button>
            </div>
          </div>
        </section>
        <aside>
          <div className="tabs" role="group" aria-label="素材类别">
            {tabs.map((t, i) => (
              <button key={t} aria-pressed={tab === t} className={tab === t ? 'active' : ''} onClick={() => go(t)}>
                <span aria-hidden="true">0{i + 1}</span>{t}
              </button>
            ))}
          </div>
          <Panels
            d={d}
            tab={tab}
            slot={slot}
            select={select}
            setTab={go}
            update={change}
            add={add}
            edit={edit}
            message={message}
          />
        </aside>
      </main>
      {photo !== null && scene.current && (
        <PhotoDialog
          studio={scene.current}
          name={name}
          initial={photo}
          saved={saved}
          design={d}
          filename={gun.name + '-' + skin.cn + '-' + d.seed}
          close={() => showPhoto(null)}
        />
      )}
      {modal && (
        <div className="scrim" onClick={() => open(null)}>
          <section
            role="dialog"
            aria-modal="true"
            className={'dialog ' + modal}
            onClick={(e) => e.stopPropagation()}
          >
            <h2>
              {{ help: '使用帮助', save: '保存方案', saved: '我的方案' }[modal]}
              <button className="tool" title="关闭" onClick={() => open(null)}>
                <X size={19} />
              </button>
            </h2>
            {modal === 'help' && (
              <div className="tips">
                <p>
                  <Rotate3D />
                  拖动旋转，滚轮缩放，右键拖动平移。双指可缩放或平移。
                </p>
                <p>
                  <MousePointer2 />
                  从贴纸库添加贴纸，拖动枪身上的贴纸来定位。点击下方贴纸位可重新编辑或删除。
                </p>
                <p>
                  <Sun />
                  切换灯光并转动枪身，观察全息变色。导入的图片使用普通贴纸材质。
                </p>
                <p>
                  <Picture />
                  「导出图片」可选择海报或渐变背景。「写实截图」可调灯光和投影。导出沿用当前视角，方案保存在当前浏览器。
                </p>
                <small>模型和材质取自 ChainSkins 转换的 CS2 资源。网页光照与游戏有差异，效果仅供预览。</small>
              </div>
            )}
            {modal === 'save' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  save()
                }}
              >
                <label>
                  方案名称
                  <input value={title} maxLength={40} onChange={(e) => rename(e.target.value)} autoFocus />
                </label>
                <p>保存在当前浏览器，可在「我的方案」中继续编辑。</p>
                <button className="primary full">
                  <Check size={17} />
                  确认保存
                </button>
              </form>
            )}
            {modal === 'saved' &&
              (saved.length ? (
                <div className="collection scroll">
                  {saved.map((s) => (
                    <div key={s.id}>
                      <button
                        className="restore"
                        onClick={() => {
                          if (!guns[s.d.gun]?.skins[s.d.skin] || guns[s.d.gun].skins[s.d.skin].previewOnly) {
                            message('当前目录暂不支持该方案的模型')
                            return
                          }
                          change(s.d)
                          go('贴纸')
                          open(null)
                          scene.current?.reset()
                        }}
                      >
                        <img src={s.image} alt="" />
                        <span>{s.title}</span>
                      </button>
                      <button
                        className="tool danger"
                        title="删除方案"
                        onClick={() => {
                          if (confirm('确认删除「' + s.title + '」？')) persist(saved.filter((a) => a.id !== s.id))
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty">
                  <Bookmark size={36} />
                  <p>还没有保存的方案</p>
                  <button onClick={() => open(null)}>返回工坊</button>
                </div>
              ))}
          </section>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
