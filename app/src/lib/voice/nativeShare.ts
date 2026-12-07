import { isTauri } from '../native'
import type { ShareChoice, ShareSource } from '../../screens/voice/SharePicker'
import type { ShareBarChain, ShareBarState } from '../../screens/sharebar/ShareBarView'
import { frameSizes, type VideoLimit } from './videoLimit'

/*
  我们自己的屏幕共享（只在 Windows 桌面版）：
  1. 共享按钮 → chooseShare() 弹自己的选择窗（SharePicker），列表和缩略图由 Rust 给（share_sources / share_thumbs）；
  2. 选好后 voice.ts 照常调 LiveKit 的 setScreenShareEnabled，它会去调 getDisplayMedia ——
     sysaudio.ts 替换过的 getDisplayMedia 看到有选好的来源（takeChoice），就不弹 WebView2 的窗口，改用 captureStream()；
  3. captureStream：Rust 用 Windows Graphics Capture 抓画面，写进和页面共用的内存（WebView2 共享缓冲区，3 块轮着用），
     每写好一帧发一个小通知；这里把那块内存包成 VideoFrame 塞进 MediaStreamTrackGenerator，得到普通的视频轨道交给 LiveKit。
     声音：共享窗口只抓那个程序的声音，共享屏幕抓整台电脑的（都排除 Stoat 自己）。
  4. 共享期间屏幕顶部出现小条（sharebar），点「停止」或者被共享的窗口关掉，都走 voice.ts 的 stopShare()。
  5. 多窗口顺序切换（选择窗的「多窗口」分页，c.chain）：换窗口全在 Rust 的抓取线程里做（规则见 src-tauri 的 screencap/chain.rs），
     同一条视频轨道，页面只看到画面尺寸变；Rust 换好 / 开始等待时发 share-chain，这里改小条、声音跟着换程序、
     都关了的时候每秒往轨道里写一张「窗口关了」的等待画面。等太久 Rust 自己停，share-ended 的 reason 是 timeout。
*/

type NativeSource = ShareSource & { pid?: number; x?: number; y?: number }
type Frame = { slot: number; gen: number; seq: number; width: number; height: number; stride: number; ts_us: number }

type WebViewBridge = {
  addEventListener(type: 'sharedbufferreceived', f: (e: { getBuffer(): ArrayBuffer; additionalData: unknown }) => void): void
  releaseBuffer(b: ArrayBuffer): void
}
const bridge = () => (window as unknown as { chrome?: { webview?: WebViewBridge } }).chrome?.webview
type Generator = MediaStreamTrack & { writable: WritableStream<VideoFrame> }
const Gen = (window as unknown as { MediaStreamTrackGenerator?: new (o: { kind: 'video' }) => Generator }).MediaStreamTrackGenerator

async function invoke<T>(cmd: string, args?: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(cmd, args)
}

let available: Promise<boolean> | undefined
/** 能不能走自己的共享：桌面版、有共享内存和 MediaStreamTrackGenerator、Rust 那边有 share_sources 命令 */
export function nativeShareAvailable() {
  available ??= !isTauri || !Gen || !bridge() ? Promise.resolve(false)
    : invoke<unknown[]>('share_sources').then(() => true, (e) => { console.warn('[share] 用不了自己的共享，改用系统的', e); return false })
  return available
}

export function listSources() {
  return invoke<NativeSource[]>('share_sources')
}

/** 一张一张收缩略图；返回取消函数（窗口关了以后到的就不要了） */
export function loadThumbs(ids: string[], onThumb: (id: string, data: string) => void) {
  let dead = false
  void (async () => {
    const { Channel } = await import('@tauri-apps/api/core')
    const ch = new Channel<{ id: string; data: string }>()
    ch.onmessage = (t) => { if (!dead) onThumb(t.id, t.data) }
    await invoke('share_thumbs', { ids, maxW: 320, onThumb: ch })
  })().catch((e) => console.warn('[share] 缩略图', e))
  return () => { dead = true }
}

/* ---------- 选择窗：界面挂在 Shell 里的 SharePickerHost，这里只管打开和拿结果 ---------- */

type Ask = { resolve: (c: ShareChoice | null) => void }
let ask: Ask | null = null
const listeners = new Set<() => void>()
export const pickerOpen = () => ask !== null
export function subscribePicker(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } }
const notify = () => listeners.forEach((f) => f())

export function chooseShare(): Promise<ShareChoice | null> {
  ask?.resolve(null)
  return new Promise((resolve) => { ask = { resolve }; notify() })
}
export function answerPicker(c: ShareChoice | null) {
  const a = ask
  ask = null
  notify()
  a?.resolve(c)
}

/* ---------- 选好的来源交给 getDisplayMedia ---------- */

/** limit：服务器对画面的限制（像素总量抓的时候就按它缩；宽高比在多窗口换窗口时查），见 videoLimit.ts */
type Chosen = ShareChoice & { limit?: VideoLimit }
let chosen: Chosen | null = null
export const setChoice = (c: ShareChoice | null, limit?: VideoLimit) => { chosen = c && { ...c, limit } }
export function takeChoice() { const c = chosen; chosen = null; return c }

/** 共享停了（界面上点停止、顶部小条点停止、被共享的窗口关了）时调的，由 voice.ts 注册。
    reason = 'timeout'：多窗口顺序切换等了 5 分钟都没有能共享的窗口，自动停的 */
let stopper: (reason?: 'timeout') => void = () => {}
export const onShareStop = (f: (reason?: 'timeout') => void) => { stopper = f }

/**
  多窗口顺序切换换窗口的那一下（关了的窗口定格、等着换下一个，约 1 秒）：voice.ts 把共享画面轨道设成静音，
  观众那边就在画面上叠「正在切换窗口…」的点阵（服务器不让发数据消息，借轨道静音这个信号）；新窗口的第一帧送出去后取消静音
*/
let holder: (hold: boolean) => void = () => {}
export const onShareHold = (f: (hold: boolean) => void) => { holder = f }

type WaitWhy = 'closed' | 'minimized' | 'unusable'
/** 等待画面上的两行字 */
const WAIT_TEXT: Record<WaitWhy, [string, string]> = {
  closed: ['窗口关了', '重新打开后会自动继续'],
  minimized: ['窗口最小化了', '还原后会自动继续'],
  unusable: ['暂时看不到这个窗口', '恢复后会自动继续'],
}

/** 多窗口顺序切换：都关了以后等多久自动停（和 Rust 的 chain::WAIT_STOP 一样） */
const WAIT_STOP = 5 * 60_000
/** 换了窗口以后小条显示「已切换到」多久 */
const SWITCHED_MS = 3000

/** live = 换好了；hold = 正在共享的没了、定格等着换；wait = 没有能换过去的在等（why）；skip = 该换到 index 了但打不开（reason），10 秒后再试 */
type ChainEvent = {
  session: number; index: number | null; total: number; state: 'live' | 'hold' | 'wait' | 'skip'
  reason: string | null; why: WaitWhy | null; hwnd: number | null; pid: number | null; title: string
}

/*
  等待画面（都关了的时候观众看到的）：深色底、居中一个窗口图标、「窗口关了」「重新打开后会自动继续」。
  按最后一帧的大小画（画面尺寸不变，编码器不用重新起），每秒一张
*/
const ICON_RECT = new Path2D('M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z')
const ICON_LINES = new Path2D('M14 4v4M18 4v4M2 8h20')
function drawWaiting(width: number, height: number, why: WaitWhy) {
  const [title, sub] = WAIT_TEXT[why]
  const c = new OffscreenCanvas(width, height)
  const g = c.getContext('2d')!
  g.fillStyle = '#1c1b1a'
  g.fillRect(0, 0, width, height)
  // 按高度定比例（810 高时图标底 96、标题 34、小字 26，和效果图 7 一样）；很窄很高的画面再按宽度封顶，小字不贴边
  const u = Math.min(height / 810, width / 1440)
  const cx = width / 2, cy = height / 2
  const box = 96 * u
  g.fillStyle = '#2b2a29'
  g.beginPath()
  g.roundRect(cx - box / 2, cy - 122 * u, box, box, 28 * u)
  g.fill()
  // lucide 的 AppWindow（24 格），画成 48 大
  const k = 2 * u
  g.save()
  g.translate(cx - 12 * k, cy - 122 * u + box / 2 - 12 * k)
  g.scale(k, k)
  g.strokeStyle = '#d6d3d1'
  g.lineWidth = 1.75
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.stroke(ICON_RECT)
  g.stroke(ICON_LINES)
  g.restore()
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const font = '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif'
  g.fillStyle = '#f5f5f4'
  g.font = `700 ${Math.round(34 * u)}px ${font}`
  g.fillText(title, cx, cy + 28 * u)
  g.fillStyle = '#a8a29e'
  g.font = `400 ${Math.round(26 * u)}px ${font}`
  g.fillText(sub, cx, cy + 98 * u)
  return c
}

/* ---------- 共享内存 ---------- */

// session → gen → slot → buffer。Rust 可能在 share_start 返回之前就把缓冲区发过来了，所以收到就先存着
const buffers = new Map<number, Map<number, ArrayBuffer[]>>()
// 已经停掉的共享：再收到它的缓冲区直接还掉
const dead = new Set<number>()
let listening = false
function listenBuffers() {
  if (listening) return
  listening = true
  bridge()!.addEventListener('sharedbufferreceived', (e) => {
    const d = e.additionalData as { stoatShare?: number; slot?: number; gen?: number } | null
    const buf = e.getBuffer()
    if (typeof d?.stoatShare !== 'number' || typeof d.slot !== 'number' || typeof d.gen !== 'number' || dead.has(d.stoatShare)) { bridge()!.releaseBuffer(buf); return }
    let s = buffers.get(d.stoatShare)
    if (!s) { s = new Map(); buffers.set(d.stoatShare, s) }
    let g = s.get(d.gen)
    if (!g) {
      // 新一代（画面尺寸变了）：旧的都还掉
      for (const [k, old] of s) if (k < d.gen) { old.forEach((b) => b && bridge()!.releaseBuffer(b)); s.delete(k) }
      g = []
      s.set(d.gen, g)
    }
    g[d.slot] = buf
  })
}
function dropSession(session: number) {
  dead.add(session)
  const s = buffers.get(session)
  buffers.delete(session)
  s?.forEach((g) => g.forEach((b) => b && bridge()!.releaseBuffer(b)))
}

const FPS = { low: 30, high: 30, text: 5 } as const
const SIZE = { low: [1280, 720], high: [1920, 1080], text: [3840, 2160] } as const

/** 按选好的来源开始抓，返回给 getDisplayMedia 的流（第一帧到了才返回，LiveKit 发布前要知道画面大小） */
export async function captureStream(c: Chosen): Promise<MediaStream> {
  listenBuffers()
  const src = c.source as NativeSource
  const gen = new Gen!({ kind: 'video' })
  const writer = gen.writable.getWriter()
  const { Channel } = await import('@tauri-apps/api/core')
  const ch = new Channel<Frame>()
  let session = -1
  let ended = false
  let first: (() => void) | undefined
  const firstFrame = new Promise<void>((r) => { first = r })
  const pending: Frame[] = []
  // 最新一帧（不管有没有送出去）和最后一次真送出去的时间：画面不动时 Windows 不出新帧，靠它定时重发
  let latest: { f: Frame; at: number } | null = null
  let sentAt = 0
  let lastTs = -1
  // 多窗口顺序切换：都关了，在放等待画面（这期间不重发最后一帧）
  let waiting: ReturnType<typeof setInterval> | undefined
  let lastSize = { width: 0, height: 0 }
  const push = (f: Frame, ts = f.ts_us): boolean => {
    if (ended || waiting) return false
    const buf = buffers.get(session)?.get(f.gen)?.[f.slot]
    // 还在写上一帧（编码器跟不上）就丢掉这帧，不越积越多
    if (!buf || (writer.desiredSize ?? 1) <= 0) return false
    // 时间戳必须一直往前走（重发的帧在原时间上往后推）
    ts = Math.max(ts, lastTs + 1)
    try {
      // Rust 在显卡上转好的 NV12：亮度 stride×height，后面紧跟交错色度（height/2 行），浏览器不用再转色。
      // 颜色按 BT.601 有限范围算的（和以前浏览器自己把 BGRA 转 I420 时一样）
      const luma = f.stride * f.height
      const frame = new VideoFrame(new Uint8Array(buf, 0, luma + luma / 2), {
        format: 'NV12', codedWidth: f.width, codedHeight: f.height, timestamp: ts,
        layout: [{ offset: 0, stride: f.stride }, { offset: luma, stride: f.stride }],
        colorSpace: { matrix: 'smpte170m', primaries: 'smpte170m', transfer: 'smpte170m', fullRange: false },
      })
      writer.write(frame).catch(() => frame.close())
      frameSizes.set(gen, { width: f.width, height: f.height })
      lastSize = { width: f.width, height: f.height }
      lastTs = ts
      sentAt = performance.now()
      first?.(); first = undefined
      return true
    } catch (e) {
      console.warn('[share] 帧', e)
      return false
    }
  }
  // 换好窗口了、等新窗口的第一帧送出去再取消静音（观众那边点阵这时才收起，不会露出静音时的黑帧）
  let unholdOnFrame = false
  let holdAt = 0
  let unholdTimer: ReturnType<typeof setTimeout> | undefined
  const receive = (f: Frame) => {
    latest = { f, at: performance.now() }
    if (push(f) && unholdOnFrame) { unholdOnFrame = false; holder(false) }
  }
  /*
    保底帧：共享一个不动的窗口时，Windows 只在画面变化时才给新帧，2 秒都可能一帧没有，
    预览是空白，后进来的人也可能一直黑屏（编码器要有帧才能出关键帧）。
    超过 1 秒没送出帧就把最新那帧再送一次（它还在共享内存里，Rust 只在有新帧时才覆盖）；
    第一帧到得比共享内存早、当时没送出去的，也靠这里补上
  */
  const keep = setInterval(() => {
    if (ended || !latest) return
    const idle = performance.now() - sentAt
    if (sentAt === 0 || idle >= 1000) push(latest.f, latest.f.ts_us + Math.round((performance.now() - latest.at) * 1000))
  }, 250)
  ch.onmessage = (f) => { if (session < 0) pending.push(f); else receive(f) }

  /* 等待画面：时间戳接着最后一帧往后走（按真实经过的时间），之后新窗口的帧（系统时钟）接得上 */
  let canvas: { why: WaitWhy; c: OffscreenCanvas } | null = null
  let waitWhy: WaitWhy = 'closed'
  let waitStopAt = 0
  const startWaiting = (why: WaitWhy) => {
    waitWhy = why
    if (waiting || !lastSize.width) return
    latest = null
    const tick = () => {
      if (ended || (writer.desiredSize ?? 1) <= 0) return
      if (canvas?.why !== waitWhy) canvas = { why: waitWhy, c: drawWaiting(lastSize.width, lastSize.height, waitWhy) }
      const ts = Math.max(lastTs + 1, lastTs + Math.round((performance.now() - sentAt) * 1000))
      try {
        const frame = new VideoFrame(canvas.c, { timestamp: ts })
        writer.write(frame).catch(() => frame.close())
        lastTs = ts
        sentAt = performance.now()
      } catch (e) {
        console.warn('[share] 等待画面', e)
      }
    }
    waiting = setInterval(tick, 1000)
    tick()
  }
  const stopWaiting = () => { clearInterval(waiting); waiting = undefined; waitStopAt = 0 }

  // 声音轨道（开了「同时共享声音」才有）：换窗口时跟着换程序
  let audio: (MediaStreamTrack & { retarget?: (pid: number | null) => Promise<void> }) | undefined
  /*
    只共享一个窗口也当成只有 1 项的顺序交给 Rust：窗口关了不马上停，放等待画面，同一个窗口（同程序、同类名、同标题）
    重新打开就继续，5 分钟没回来才停。整个屏幕不走这条
  */
  const single = !c.chain && src.kind === 'window'
  const chain = c.chain ?? (single
    ? [{ key: 'single', id: src.id, exe: src.exe ?? '', cls: src.cls ?? '', title: src.title, app: src.app, icon: src.icon }]
    : undefined)
  const onChain = (e: ChainEvent) => {
    if (e.session !== session || ended || !chain) return
    if (e.state === 'skip') {
      console.warn(`[share] 该换到第 ${(e.index ?? 0) + 1} 个窗口「${e.title}」，换不过去：${e.reason ?? '打不开'}，10 秒后再试`)
      return
    }
    if (e.state === 'hold') {
      // 之后收到的帧都是新窗口的：旧窗口的最后一帧不再重发
      latest = null
      holdAt = performance.now()
      unholdOnFrame = false
      clearTimeout(unholdTimer)
      holder(true)
      return
    }
    if (e.state === 'wait') {
      // 等的原因变了（比如开着的窗口被最小化）Rust 会再发一次：换等待画面上的字，倒计时不重来
      const why = e.why ?? 'closed'
      waitStopAt ||= Date.now() + WAIT_STOP
      startWaiting(why)
      unholdOnFrame = false
      clearTimeout(unholdTimer)
      holder(false)
      void audio?.retarget?.(null)
      setBarChain({ index: 0, total: e.total, phase: 'waiting', stopAt: waitStopAt, why })
      return
    }
    stopWaiting()
    // 新窗口的帧可能比这个事件先到（已经送出去了）就马上取消静音，不然等下一帧；画面不动的窗口最多等 2 秒
    if (latest && latest.at > holdAt) holder(false)
    else {
      unholdOnFrame = true
      clearTimeout(unholdTimer)
      unholdTimer = setTimeout(() => { if (unholdOnFrame) { unholdOnFrame = false; holder(false) } }, 2000)
    }
    const entry = e.index === null ? undefined : chain[e.index]
    if (e.pid) void audio?.retarget?.(e.pid)
    if (bar) bar.name = entry?.app || e.title || bar.name
    // 只共享一个窗口：回来了就是原样，小条上不显示序号和「已切换到」
    setBarChain(single ? undefined : { index: (e.index ?? 0) + 1, total: e.total, phase: 'switched' })
    if (e.hwnd) invoke('sharebar_open', { hwnd: e.hwnd }).catch(() => {})
  }

  let unlisten: (() => void) | undefined
  let unchain: (() => void) | undefined
  const stop = () => {
    if (ended) return
    ended = true
    clearInterval(keep)
    stopWaiting()
    unholdOnFrame = false
    clearTimeout(unholdTimer)
    unlisten?.()
    unchain?.()
    if (session >= 0) { invoke('share_stop', { session }).catch(() => {}); dropSession(session) }
    writer.close().catch(() => {})
    closeBar()
  }

  try {
    const [fw, fh] = SIZE[c.quality]
    const { listen } = await import('@tauri-apps/api/event')
    // 换窗口的事件可能来得很早：先订阅，session 还没拿到时来的不认（onChain 里比对 session）
    if (chain) unchain = await listen<ChainEvent>('share-chain', (e) => onChain(e.payload))
    const lim = c.limit
    session = await invoke<number>('share_start', {
      id: src.id, fps: FPS[c.quality], maxW: fw, maxH: fh, maxPixels: lim?.maxPixels || null, cursor: true,
      chain: chain?.map((e) => ({ id: e.id ?? null, exe: e.exe || null, cls: e.cls, title: e.title })) ?? null,
      minRatio: lim && Number.isFinite(lim.minRatio) && lim.minRatio > 0 ? lim.minRatio : null,
      maxRatio: lim && Number.isFinite(lim.maxRatio) ? lim.maxRatio : null,
      onFrame: ch,
    })
    pending.splice(0).forEach((f) => receive(f))
    const un = await listen<{ session: number; reason: string }>('share-ended', (e) => {
      if (e.payload.session === session) { stop(); stopper(e.payload.reason === 'timeout' ? 'timeout' : undefined) }
    })
    if (ended) un(); else unlisten = un
    const ok = await Promise.race([firstFrame.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))])
    if (!ok) throw new Error('抓不到画面')
  } catch (e) {
    stop()
    throw e
  }

  // LiveKit 停止共享时会调 track.stop()：顺便停掉原生抓取和小条
  const original = gen.stop.bind(gen)
  gen.stop = () => { stop(); original() }
  const stream = new MediaStream([gen])

  if (c.audio) {
    try {
      const { nativeTrack } = await import('./sysaudio')
      const a = await nativeTrack(src.kind === 'window' ? src.pid : undefined)
      audio = a
      stream.addTrack(a)
    } catch (e) {
      console.error('[share] 抓声音失败，只共享画面', e)
    }
  }
  openBar(c, chain && !single ? { index: chain.findIndex((e) => e.id === src.id) + 1, total: chain.length, phase: 'live' } : undefined)
  return stream
}

/* ---------- 顶部小条 ---------- */

type BarState = Omit<ShareBarState, 'collapsed'>
let bar: BarState | null = null
let barUn: (() => void)[] = []
let switchedTimer: ReturnType<typeof setTimeout> | undefined

/** 多窗口顺序切换：改小条上的序号 / 状态。「已切换到」3 秒后变回「正在共享」 */
function setBarChain(c: ShareBarChain | undefined) {
  if (!bar) return
  bar.chain = c
  clearTimeout(switchedTimer)
  if (c?.phase === 'switched') {
    switchedTimer = setTimeout(() => {
      if (bar?.chain === c) { bar.chain = { ...c, phase: 'live' }; void pushBar() }
    }, SWITCHED_MS)
  }
  void pushBar()
}

async function pushBar() {
  if (!bar) return
  const { emitTo } = await import('@tauri-apps/api/event')
  await emitTo('sharebar', 'sharebar-state', bar).catch(() => {})
}

async function openBar(c: ShareChoice, chain?: ShareBarChain) {
  const src = c.source as NativeSource
  bar = { name: src.kind === 'window' ? (src.app || src.title) : src.title, kind: src.kind, audio: c.audio, since: Date.now(), chain }
  try {
    const { listen } = await import('@tauri-apps/api/event')
    barUn.forEach((f) => f())
    barUn = [
      await listen('sharebar-ready', () => void pushBar()),
      await listen<string>('sharebar-action', (e) => { if (e.payload === 'stop') stopper() }),
    ]
    if (!bar) { closeBar(); return }
    await invoke('sharebar_open', src.kind === 'window' ? { hwnd: Number(src.id.split(':')[1]) } : { x: (src.x ?? 0) + 1, y: (src.y ?? 0) + 1 })
    void pushBar()
  } catch (e) {
    console.warn('[share] 小条', e)
  }
}

function closeBar() {
  if (!bar) return
  bar = null
  clearTimeout(switchedTimer)
  barUn.forEach((f) => f())
  barUn = []
  invoke('sharebar_close').catch(() => {})
}
