import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { AudioLines, HeadphoneOff, Headphones, Maximize2, Mic, Minimize2, MicOff, MonitorUp, MonitorX, PhoneOff, Video, VideoOff, Volume1, Volume2, VolumeOff, VolumeX } from 'lucide-react'
import { ChannelGlyph } from '../../components/ChannelGlyph'
import { isPrivateChannel } from '../../lib/privateChannel'
import { useClient } from '../../lib/client'
import { noDfn, setSettings, useSettings } from '../../lib/settings'
import { useSnapshot } from '../../lib/solid'
import { joinVoice, leaveVoice, micAnalyser, toggleDeafen, toggleCamera, toggleMute, toggleShare, useVoice, watchVideo, type VideoKind } from '../../lib/voice/voice'
import { useWatchRequest } from '../../lib/voice/watch'
import { useStreamSound } from '../../lib/voice/streamSound'
import { usePhone } from '../../lib/layout'
import { DotTwinkle } from '../../components/DotTwinkle'
import { useBgmAudible } from '../../lib/voice/bgm'
import { Avatar, DotWave, Key, Live, MusicMark, Roll, clock, cx, soft, spring, useNow } from '../../ui'
import { inCall, useVoicePeople, type VoicePerson } from './people'
import { PersonMenu } from './PersonMenu'
import { StageChat } from './StageChat'
import { SOFT_LONG, SoftBadge } from './SoftBadge'

/*
  语音频道的主画面：
  - 没加入：显示谁在里面，一个大的「加入语音」
  - 加入后：成员平铺成卡片，说话的人头像出波纹，开了摄像头的卡片里是画面；有人共享屏幕时画面放大在上面，
    其他人排成一行在下面，点卡片切换看谁（摄像头也能点开放大）
  - 底部控制栏：静音、关闭声音、摄像头、共享屏幕、降噪、断开
*/

/** 屏幕共享 / 摄像头画面：订阅轨道、挂到 <video> 上；还没出画面时用点阵闪烁占位。自己的摄像头左右镜像，跟照镜子一样 */
export function Stream({ identity, big, kind = 'screen', mirror, fit = 'contain' }: { identity: string; big?: boolean; kind?: VideoKind; mirror?: boolean; fit?: 'contain' | 'cover' }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setSize(null)
    const onSize = () => el.videoWidth && setSize({ w: el.videoWidth, h: el.videoHeight })
    el.addEventListener('resize', onSize)
    el.addEventListener('loadeddata', onSize)
    const stop = watchVideo(identity, kind, el)
    return () => { stop(); el.removeEventListener('resize', onSize); el.removeEventListener('loadeddata', onSize) }
  }, [identity, kind])
  /*
    多窗口顺序切换正在换窗口（直播者那边把画面轨道静音了，约 1 秒）：叠和「正在连接画面…」一样的点阵。
    取消静音以后等下一帧真画面画出来再收起（多等 150 ms，免得露出静音时的黑帧）；画面不动的窗口最多等 1.5 秒
  */
  const hold = useVoice().streamHold.includes(identity) && kind === 'screen'
  const [cover, setCover] = useState(false)
  useEffect(() => {
    if (hold) { setCover(true); return }
    const el = ref.current
    let done = false
    let later: ReturnType<typeof setTimeout> | undefined
    const off = () => { if (!done) { done = true; later = setTimeout(() => setCover(false), 150) } }
    const cap = setTimeout(off, 1500)
    const id = el && 'requestVideoFrameCallback' in el ? el.requestVideoFrameCallback(off) : 0
    return () => { clearTimeout(cap); clearTimeout(later); if (el && id) el.cancelVideoFrameCallback(id) }
  }, [hold])
  const switching = !!size && (hold || cover)
  return (
    // 有画面了才垫黑底：先垫的话，占位那层是浅色，圆角边上会透出一圈细黑线
    <div className={cx('absolute inset-0', size && 'bg-shade')}>
      <video ref={ref} autoPlay playsInline muted className={cx('absolute inset-0 size-full transition-opacity duration-500', fit === 'cover' ? 'object-cover' : 'object-contain', mirror && '-scale-x-100', size ? 'opacity-100' : 'opacity-0')} />
      <AnimatePresence>
        {(!size || switching) && (
          <motion.div key="l" className="absolute inset-0 bg-surface" initial={switching ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: switching ? 0.18 : 0.3 }}>
            <DotTwinkle className="absolute inset-0 size-full" />
            <span className="lcd absolute top-3 left-3 rounded-lg px-2 py-1 font-mono text-[10.5px] text-sub">{kind === 'camera' ? '正在打开摄像头…' : switching ? '正在切换窗口…' : '正在连接画面…'}</span>
          </motion.div>
        )}
      </AnimatePresence>
      {size && big && kind === 'screen' && !switching && <span className="absolute top-3 left-3 rounded-lg bg-shade/45 px-2 py-1 font-mono text-[10.5px] text-white/85 backdrop-blur @max-[408px]:flex @max-[408px]:h-8 @max-[408px]:items-center @max-[408px]:py-0">{size.w}×{size.h}</span>}
    </div>
  )
}

/** 这个元素现在是不是全屏的那个（按 Esc、点「退出全屏」退出时也会跟着变） */
function useFullscreen(ref: React.RefObject<HTMLElement | null>) {
  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(!!ref.current && document.fullscreenElement === ref.current)
    on()
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [ref])
  return full
}

/** 浏览器能不能让元素全屏（iPhone 的 Safari 不能，全屏键就不显示） */
const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled

/** 控制条上的方块按钮：32 框配 16 的图标 */
const ctlKey = 'grid size-8 shrink-0 place-items-center rounded-lg text-white'
/** 鼠标在画面上停住多久后收起控制条 */
const CTL_IDLE_MS = 2500

/*
  控制条平时藏着：鼠标在画面上移动时出现，停住 2.5 秒（或移出画面）收起，像视频播放器；鼠标放在控制条上时不收。
  键盘移进来时也出现；手指设备一直显示。全屏时收起控制条的同时把鼠标指针也藏起来
*/
function useControlsShown() {
  const [shown, setShown] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const over = useRef(false)
  useEffect(() => () => clearTimeout(timer.current), [])
  const later = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setShown(false), CTL_IDLE_MS) }
  return {
    shown,
    tile: {
      onPointerMove: (e: React.PointerEvent) => { if (e.pointerType !== 'mouse') return; setShown(true); if (over.current) clearTimeout(timer.current); else later() },
      onPointerLeave: () => { clearTimeout(timer.current); over.current = false; setShown(false) },
    },
    bar: {
      onPointerEnter: () => { over.current = true; clearTimeout(timer.current) },
      onPointerLeave: () => { over.current = false; later() },
    },
  }
}

/*
  观众调直播声音（右下角，和全屏键排在一起）：
  - 关着（每次直播都从关开始）：一个「声音关着」的小键，点一下打开；这时那一路声音不订阅、不下载
  - 开着：音量条 + 百分比，0–200%，双击音量条回到 100%；画面窄（手机竖屏）时整条挪到右上角（见 Tile）；
    再窄（320 宽的手机）放不下音量条，只留开关，音量去长按菜单里调
  - 开关键始终是同一个元素、固定在这一条的右端：开关前后位置不跳（连点两下不会点到画面上取消放大），键盘焦点也不丢
  - 直播的人没带声音：键变灰，提示「没有共享声音」；手机上看不到提示，就不显示
  - 什么时候显示见 useControlsShown
*/
function StreamSound({ id, name, has }: { id: string; name: string; has: boolean }) {
  const { on, vol, toggle, setVol } = useStreamSound(id)
  if (!has) return (
    <span title="对方没有共享声音" className={cx(ctlKey, 'bg-shade/45 text-white/55 backdrop-blur pointer-coarse:hidden')}><VolumeOff size={16} /></span>
  )
  const Icon = !on || vol === 0 ? VolumeX : vol < 0.5 ? Volume1 : Volume2
  return (
    <div className={cx('flex h-8 min-w-0 items-center rounded-lg bg-shade/45 text-white backdrop-blur')}>
      {on && (
        <>
          <input type="range" aria-label={`${name} 的直播音量`} min={0} max={2} step={0.01} value={vol} title="双击回到 100%"
            onChange={(e) => setVol(+e.target.value)} onDoubleClick={() => setVol(1)}
            style={{ '--p': `${(vol / 2) * 100}%` } as React.CSSProperties} className="stream-range ml-3 w-[84px] @max-[340px]:hidden" />
          <span className="w-11 shrink-0 text-right font-mono text-[10.5px] text-white/85 tabular-nums @max-[340px]:hidden">{Math.round(vol * 100)}%</span>
        </>
      )}
      <button aria-label={on ? '关闭直播声音' : '打开直播声音'} title={on ? '关闭直播声音' : '直播声音关着，点击打开'} onClick={toggle}
        className={cx(ctlKey, on ? 'hover:bg-white/10' : 'hover:bg-shade/60')}><Icon size={16} /></button>
    </div>
  )
}

export function Tile({ p, speaking, live, focused, compact, onClick, me }: { p: VoicePerson; speaking: boolean; live?: boolean; focused?: boolean; compact?: boolean; onClick?: () => void; me?: boolean }) {
  // 放大的卡片优先放屏幕共享；没共享、开着摄像头就放摄像头
  const screen = !!live && !!focused
  const cam = !screen && !!p.cam
  const showStream = screen || cam
  const localMuted = !!useSettings().userMutes[p.id]
  const musicOff = !!useSettings().musicMutes[p.id] && !me
  const musicTip = musicOff ? '在放背景音乐（你没在听）' : '正在放背景音乐'
  const musicCls = showStream ? (musicOff ? 'text-white/55' : 'text-[color-mix(in_srgb,var(--color-music)_55%,white)]') : undefined
  const hasSound = useVoice().streamAudio.includes(p.id)
  const box = useRef<HTMLDivElement>(null)
  const canFull = canFullscreen && showStream && !compact && (!!focused || screen)
  // 放大看别人的直播时才有声音控制（自己的直播自己不收听）
  const sound = screen && !compact && !me
  const full = useFullscreen(box)
  const ctl = useControlsShown()
  const hasCtl = sound || canFull
  const soundOn = useStreamSound(p.id).on
  // 控制条在右下角时，名字那一行右边让出它的宽度（键 32、音量条整条 172、间距 8，再留 6）
  const ctlW = hasCtl ? (sound ? (hasSound && soundOn ? 172 : 32) : 0) + (sound && canFull ? 8 : 0) + (canFull ? 32 : 0) + 6 : 0
  // 全屏中这张卡片不再该全屏（画面停了、换成看别人）：退出全屏，免得把一张小卡片撑满屏幕
  useEffect(() => { if (full && !canFull) document.exitFullscreen().catch(() => {}) }, [full, canFull])
  const toggleFull = () => (full ? document.exitFullscreen() : box.current?.requestFullscreen())?.catch(() => {})
  return (
    <motion.div layout layoutId={'tile-' + p.id} transition={soft} ref={box} onClick={full ? undefined : onClick} role={onClick && !full ? 'button' : undefined} {...(hasCtl ? ctl.tile : {})}
      className={cx('group overflow-hidden rounded-[22px] text-left [&:fullscreen]:rounded-none', onClick && !full && 'cursor-pointer', full && hasCtl && !ctl.shown && 'cursor-none',
        'lcd', compact ? 'relative h-[112px] w-[176px] shrink-0' : focused ? 'absolute inset-0' : 'relative size-full min-h-[120px]',
        speaking && !showStream && 'ring-2 ring-rose/70')}>
      <PersonMenu id={p.id} name={p.name} disabled={me} className="@container absolute inset-0">
      {/* 卡片矮的时候头像往上让出名字那一行，不被名字条盖住；176 高以上放得下，头像回到正中 */}
      {screen ? <Stream identity={p.id} big={!compact} /> : cam ? <Stream identity={p.id} kind="camera" mirror={me} fit={focused ? 'contain' : 'cover'} /> : (
        <div className="absolute inset-x-0 top-0 bottom-[clamp(0px,calc(176px-100%),36px)] grid place-items-center">
          <Avatar id={p.id} name={p.name} src={p.avatar} size={compact ? 44 : 76} speaking={speaking} />
        </div>
      )}
      <div className={cx('absolute inset-x-3 bottom-3 flex items-center gap-1.5 pr-(--ctlw) @max-[408px]:pr-0', hasCtl && 'min-h-8 @max-[408px]:min-h-0')} style={{ '--ctlw': `${ctlW}px` } as React.CSSProperties}>
        <span className={cx('flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-semibold', showStream ? 'bg-shade/45 text-white backdrop-blur' : 'bg-paper/80 text-ink')}>
          <span className="truncate">{p.name}</span>
          {p.micOff && <MicOff size={12} className="shrink-0 text-rose" />}
          {p.deaf && <HeadphoneOff size={12} className="shrink-0 text-rose" />}
          {localMuted && <span title="你在本机把他静音了"><VolumeX size={12} className="shrink-0 text-rose" /></span>}
          {/* 放大的那张：音符跟在名字条里（右上角可能是声音控制条）。压在画面上时用亮一档的颜色 */}
          {p.music && focused && <span title={musicTip} className="flex shrink-0"><MusicMark size={12} off={musicOff} color={musicCls} /></span>}
        </span>
        {live && <Live solid={showStream} />}
        {cam && !live && <span className="grid size-6 place-items-center rounded-lg bg-shade/45 text-white backdrop-blur"><Video size={12} /></span>}
      </div>
      {/* 背景音乐：没放大的卡片（平铺、底下一排小卡片、手机两列）放在右上角的小方块里，不和名字、静音图标、LIVE 抢那一行。
          24 的方块放 12 的音符，差 12 居中不偏；离边 12，和名字条对称 */}
      {p.music && !focused && (
        <span title={musicTip} className={cx('absolute top-3 right-3 grid size-6 place-items-center rounded-lg', showStream ? 'bg-shade/45 backdrop-blur' : 'bg-paper/80')}>
          <MusicMark size={12} off={musicOff} color={musicCls} />
        </span>
      )}
      {hasCtl && (
        // 控制条上的点击、拖动不算点画面（不会取消放大），长按也不弹菜单
        <div {...ctl.bar} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
          className={cx('absolute right-3 bottom-3 flex items-center gap-2 transition-opacity duration-200 has-focus-visible:opacity-100 pointer-coarse:opacity-100', ctl.shown ? 'opacity-100' : 'opacity-0',
            // 画面窄（手机竖屏）：控制条挪到右上角，和左上角的分辨率标签对齐（两边都是 32 高），名字那一行整行留给名字
            '@max-[408px]:top-3 @max-[408px]:bottom-auto')}>
          {sound && <StreamSound id={p.id} name={p.name} has={hasSound} />}
          {canFull && (
            <button aria-label={full ? '退出全屏' : '全屏'} title={full ? '退出全屏（Esc）' : '全屏'} onClick={toggleFull}
              className={cx(ctlKey, 'bg-shade/45 backdrop-blur hover:bg-shade/60')}>
              {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          )}
        </div>
      )}
      </PersonMenu>
    </motion.div>
  )
}

export function VoiceStage({ channelId, serverId, onChat }: { channelId: string; serverId?: string; onChat: () => void }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const bgmOn = useBgmAudible()
  const s = useSettings()
  const now = useNow()
  const meId = c.user?.id ?? ''
  const name = useSnapshot(() => c.channels.get(channelId)?.name ?? '', [channelId])
  const priv = useSnapshot(() => isPrivateChannel(c.channels.get(channelId)), [channelId])
  const otherName = useSnapshot(() => (v.channelId && v.channelId !== channelId ? c.channels.get(v.channelId)?.name : undefined), [v.channelId, channelId])
  const joined = v.channelId === channelId && v.status !== 'idle'
  const server = useVoicePeople(channelId, serverId)
  const ppl = joined ? inCall(server, v, meId, bgmOn) : server
  const start = ppl.length ? Math.min(...ppl.map((p) => p.joinedAt)) : now

  const streamers = joined ? ppl.filter((p) => v.streams.includes(p.id)).map((p) => p.id) : []
  // 能点开放大的：在共享屏幕或开着摄像头的人
  const visual = joined ? ppl.filter((p) => p.live || p.cam).map((p) => p.id) : []
  const [focus, setFocus] = useState<string | null>(null)
  // 有人开始共享时自动放大；正在看的人停了（也没开摄像头）就换下一个
  useEffect(() => { if (focus && !visual.includes(focus)) setFocus(streamers[0] ?? null) }, [visual.join(), focus])
  useEffect(() => { if (!focus && streamers.length) setFocus(streamers.find((id) => id !== meId) ?? streamers[0]) }, [streamers.join()])
  // 资料卡上点了「观看直播」：那个人出现了就放大他
  useWatchRequest(visual, setFocus)
  const others = ppl.filter((p) => p.id !== focus)
  const fp = ppl.find((p) => p.id === focus)
  const cols = ppl.length <= 1 ? 1 : ppl.length <= 4 ? 2 : ppl.length <= 9 ? 3 : 4
  const nrOn = s.noise !== 'off'

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col py-2">
      <div className="raised flex min-h-0 flex-1 flex-col rounded-[26px]">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose"><ChannelGlyph kind="voice" size={18} locked={priv} /></div>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[16px] font-bold">{name}</div>
            <div className="font-mono text-[11.5px] text-faint tabular-nums"><Roll value={ppl.length} /> 人{ppl.length ? ` · ${clock(now - start)}` : ''}</div>
          </div>
          <div className="flex-1" />
          <StageChat channelId={channelId} onChat={onChat} />
        </header>

        {!joined ? (
          <div className="grid min-h-0 flex-1 place-items-center p-6">
            <div className="lcd relative flex w-[min(460px,100%)] flex-col items-center overflow-hidden rounded-[24px] px-6 py-8">
              <div className="dots-rose absolute inset-0 opacity-15" />
              <div className="relative flex -space-x-2">
                {ppl.slice(0, 6).map((p) => <span key={p.id} className="rounded-full ring-[3px] ring-field"><Avatar id={p.id} name={p.name} src={p.avatar} size={44} /></span>)}
                {!ppl.length && <span className="grid size-12 place-items-center rounded-full bg-rose-soft text-rose"><Volume2 size={22} /></span>}
              </div>
              <div className="relative mt-4 text-[15px] font-bold">{ppl.length ? `${ppl.slice(0, 3).map((p) => p.name).join('、')}${ppl.length > 3 ? ` 等 ${ppl.length} 人` : ''}在聊` : '现在没人'}</div>
              {otherName && <div className="relative mt-1 text-[12.5px] text-sub">加入后会离开「{otherName}」</div>}
              <motion.button whileTap={{ scale: 0.96 }} transition={spring} onClick={() => joinVoice(c, channelId)} disabled={v.status === 'connecting'}
                className="relative mt-5 flex h-10 items-center gap-2 rounded-[13px] bg-rose px-6 text-[14px] font-bold text-white hover:brightness-105 disabled:opacity-60">
                <Volume2 size={17} />{v.status === 'connecting' && v.channelId === channelId ? '连接中…' : '加入语音'}
              </motion.button>
            </div>
          </div>
        ) : (
          <LayoutGroup>
            {/* 几层框都往外让 1 像素：会裁内容的框贴着卡片时，卡片最外面那条描边会被裁掉 */}
            <div className="-mt-px flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 pt-px pb-3">
              {fp ? (
                <>
                  <div className="relative min-h-0 flex-1">
                    <Tile p={fp} me={fp.id === meId} speaking={v.speaking.includes(fp.id)} live={streamers.includes(fp.id)} focused onClick={() => setFocus(null)} />
                  </div>
                  <div className="-m-px flex shrink-0 justify-center-safe gap-3 overflow-x-auto p-px">
                    {others.map((p) => <Tile key={p.id} p={p} me={p.id === meId} compact speaking={v.speaking.includes(p.id)} live={streamers.includes(p.id)} onClick={visual.includes(p.id) ? () => setFocus(p.id) : undefined} />)}
                  </div>
                </>
              ) : (
                <div className="-m-px grid min-h-0 flex-1 gap-3 overflow-y-auto p-px" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridAutoRows: 'minmax(120px, 1fr)' }}>
                  {ppl.map((p) => <Tile key={p.id} p={p} me={p.id === meId} speaking={v.speaking.includes(p.id)} live={streamers.includes(p.id)} onClick={visual.includes(p.id) ? () => setFocus(p.id) : undefined} />)}
                </div>
              )}
            </div>
          </LayoutGroup>
        )}

        {joined && (
          // 卡片窄（最小窗口 + 界面放大）时按键栏跟着收：先藏波形（左下角通话卡上还有一份），再把「断开」收成图标，最后去掉分隔线、收紧间距
          <div className="@container flex shrink-0 justify-center pb-4">
            <div className="raised flex items-center gap-1.5 rounded-[20px] p-2 @max-[320px]:gap-1 @max-[320px]:p-1.5">
              <div className="lcd mr-1 flex h-10 items-center gap-2 rounded-[13px] px-3 @max-[460px]:hidden">
                <DotWave live={v.micLive} source={micAnalyser} cols={14} />
              </div>
              <Key label={v.muted || v.deafened ? '取消静音' : '静音'} on={v.muted || v.deafened} led={v.muted || v.deafened} onClick={toggleMute} size={40}>{v.muted || v.deafened ? <MicOff size={18} /> : <Mic size={18} />}</Key>
              <Key label={v.deafened ? '开启声音' : '关闭声音'} on={v.deafened} led={v.deafened} onClick={toggleDeafen} size={40}>{v.deafened ? <HeadphoneOff size={18} /> : <Headphones size={18} />}</Key>
              <CamKey size={40} />
              <Key label={!v.canVideo && !v.sharing ? '这里不能共享屏幕' : v.sharing ? '停止共享' : '共享屏幕'} detail={v.sharing && v.shareSoftware ? SOFT_LONG : undefined} on={v.sharing} led={v.sharing && !v.shareSoftware} onClick={toggleShare} size={40} disabled={!v.canVideo && !v.sharing} className="disabled:opacity-40">{v.sharing ? <MonitorX size={18} /> : <MonitorUp size={18} />}{v.sharing && v.shareSoftware && <SoftBadge />}</Key>
              <Key label={nrOn ? (s.noise === 'browser' ? '降噪：系统自带（点击关闭）' : '降噪：DeepFilterNet（点击关闭）') : '降噪已关闭（点击开启）'} on={nrOn} onClick={() => setSettings({ noise: nrOn ? 'off' : noDfn ? 'browser' : 'deepfilter' })} size={40}><AudioLines size={18} /></Key>
              <span className="mx-1 h-6 w-px shrink-0 bg-edge @max-[320px]:hidden" />
              <motion.button whileTap={{ scale: 0.95 }} transition={spring} onClick={leaveVoice} aria-label="断开" title="断开"
                className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-[12px] bg-rose px-4 text-[13.5px] font-semibold whitespace-nowrap text-white hover:brightness-105 @max-[360px]:w-10 @max-[360px]:px-0">
                <PhoneOff size={18} className="shrink-0" /><span className="@max-[360px]:hidden">断开</span>
              </motion.button>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}

/** 摄像头开关；没有 Video 权限时变灰。电脑上设置里没打开「通话里显示摄像头」就不出现（摄像头正开着时照样显示，好关掉）；
    手机布局一直显示：手机不能共享屏幕，摄像头是唯一能发出去的画面 */
export function CamKey({ size, icon = 18 }: { size: number; icon?: number }) {
  const v = useVoice()
  const s = useSettings()
  const phone = usePhone()
  if (!phone && !s.camera && !v.camera) return null
  return (
    <Key label={!v.canVideo ? '这里不能开摄像头' : v.camera ? '关闭摄像头' : '打开摄像头'} on={v.camera} led={v.camera} onClick={toggleCamera} size={size} disabled={!v.canVideo && !v.camera} className="disabled:opacity-40">
      {v.camera ? <Video size={icon} /> : <VideoOff size={icon} />}
    </Key>
  )
}
