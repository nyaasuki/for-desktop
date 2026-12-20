import { useSyncExternalStore } from 'react'
import type { Client } from '../../stoat'
import { isMacApp, isTauri } from '../native'
import { getSettings, subscribeSettings } from '../settings'
import { exeName, HIDE_EXE, matchGame, toActivity, zhName, type Detected } from './index'

/*
  每 15 秒看一眼正在运行的程序，认出游戏就写进自己的 status.activity，游戏关了就清掉。
  开始时间用游戏进程的启动时间，客户端晚开或者中途重开也不会变成「刚刚开始」。
  只在游戏变了的时候才发请求。重新连上服务器时补发一次（服务器在最后一个连接断开时会自动清掉）。
  关窗口前也清一次，免得同时开着的网页端还挂着「正在玩」。
*/

const EVERY = 15_000

type State = { game?: Detected; since?: number; procs: string[] }
let state: State = { procs: [] }
const subs = new Set<() => void>()
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; subs.forEach((f) => f()) }

/** 设置页用：现在认出的游戏、正在运行的程序 */
export function useGameDetect() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => state)
}

/*
  Mac：游戏表（Discord 的列表）几乎只有 Windows 的程序名，Mac 上另外问 Rust 哪些正在运行的 .app 是游戏
  （Info.plist 写了游戏分类，或者装在 Steam 库里，见 procs_mac.rs）。表和自己加的优先
*/
type GameApp = { path: string; name: string; steam?: string | null }
async function macGame(hidden: string[]): Promise<Detected | undefined> {
  const { invoke } = await import('@tauri-apps/api/core')
  const apps = await invoke<GameApp[]>('game_apps').catch(() => [])
  for (const a of apps) {
    const exe = exeName(a.path)
    const name = zhName(a.name)
    if (hidden.includes(HIDE_EXE + exe) || hidden.includes(name)) continue
    return { name, exe, path: a.path, steam: a.steam ?? undefined }
  }
  return undefined
}

async function listProcesses(): Promise<string[]> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string[]>('list_processes').catch(() => [])
  }
  // 浏览器里调界面用：window.__procs = ['C:/Games/Stardew Valley/Stardew Valley.exe']
  return import.meta.env.DEV ? ((window as { __procs?: string[] }).__procs ?? []) : []
}

/** 一次登录的识别：客户端、服务器上挂着的状态、发请求的队列都跟着它。退出或换号后旧的一轮写不进新的 */
type Session = { c: Client; sent?: string; chain: Promise<unknown>; stopped: boolean }
let session: Session | undefined

/** 排进这一轮的队列，一个一个发：首次发布还没回来时清除也会等它，不会漏清 */
function push(ss: Session, g: Detected | undefined, since: number | undefined): Promise<unknown> {
  const run = ss.chain.then(async () => {
    const me = ss.c.user
    if (!me) return
    // 隐身的时候服务器不存 activity（也会清掉），不用发；回到在线后下一轮会重新发
    if (me.presence === 'Invisible') { ss.sent = undefined; return }
    const key = g ? `${g.name}|${g.exe}|${since ?? ''}` : undefined
    if (key === ss.sent) return
    try {
      if (g) await me.edit({ status: { activity: toActivity(g, new Date(since ?? Date.now())) } } as never)
      else await me.edit({ remove: ['StatusActivity'] } as never)
      ss.sent = key
    } catch { /* 服务器不支持（官方后端）或者网络问题，下一轮再试 */ }
  })
  ss.chain = run.catch(() => {})
  return run
}

/** 游戏是什么时候开的：问系统这个进程什么时候启动；问不到（浏览器里、权限不够）给 undefined */
async function startedAt(g: Detected): Promise<number | undefined> {
  if (!isTauri) return undefined
  const { invoke } = await import('@tauri-apps/api/core')
  const t = await invoke<number | null>('process_started', { exe: g.exe, path: g.path ?? null }).catch(() => null)
  return typeof t === 'number' && Number.isFinite(t) && t > 0 && t <= Date.now() ? t : undefined
}

async function tick(ss: Session) {
  const s = getSettings()
  const procs = await listProcesses()
  const g = !s.gameDetect ? undefined
    : (await matchGame(procs, s.customGames, s.hiddenGames)) ?? (isMacApp ? await macGame(s.hiddenGames) : undefined)
  // 扫描的时候已经退出或者换号了：结果不要了
  if (ss.stopped || session !== ss) return
  const same = g?.name === state.game?.name && g?.exe === state.game?.exe
  // 同一个游戏也每轮问一次开始时间：两次扫描之间关掉又重开了，开始时间会变，计时重新算。
  // 问不到时：同一个游戏接着用原来的，新游戏从现在算
  const asked = g ? await startedAt(g) : undefined
  const since = !g ? undefined
    : same && state.since !== undefined && (asked === undefined || Math.abs(asked - state.since) < 2000) ? state.since
    : asked ?? Date.now()
  if (ss.stopped || session !== ss) return
  set({ procs, game: g, since })
  await push(ss, g, since)
}

/** 清掉服务器上挂着的（最多等 1.5 秒）。关窗口前用；退出登录时 startGameDetect 返回的函数会调 */
export async function clearActivity(ss = session) {
  if (!ss) return
  // 还在排队的首次发布也算：排在它后面清
  await Promise.race([push(ss, undefined, undefined), new Promise((r) => setTimeout(r, 1500))])
}

/** 登录后开始识别，返回停止函数（退出登录时调用，顺便清掉） */
export function startGameDetect(c: Client) {
  const ss: Session = { c, chain: Promise.resolve(), stopped: false }
  session = ss
  let timer: ReturnType<typeof setTimeout> | undefined
  let busy = false
  let again = false
  const loop = async (): Promise<void> => {
    if (ss.stopped) return
    if (busy) { again = true; return }
    busy = true
    clearTimeout(timer)
    await tick(ss).catch(() => {})
    busy = false
    if (ss.stopped) return
    if (again) { again = false; return loop() }
    timer = setTimeout(loop, EVERY)
  }
  const now = () => { void loop() }
  // 重连后服务器那边已经清掉了，重新发
  const onReady = () => { if (ss.stopped) return; ss.sent = undefined; const { game, since } = state; void push(ss, game, since) }
  c.on('ready', onReady)
  const unsub = subscribeSettings(() => {
    const s = getSettings()
    const k = JSON.stringify([s.gameDetect, s.customGames, s.hiddenGames])
    if (k !== last) { last = k; now() }
  })
  let last = JSON.stringify([getSettings().gameDetect, getSettings().customGames, getSettings().hiddenGames])
  void loop()
  return () => {
    ss.stopped = true
    clearTimeout(timer)
    unsub()
    c.off('ready', onReady)
    void clearActivity(ss)
    if (session === ss) {
      session = undefined
      set({ game: undefined, since: undefined })
    }
  }
}
