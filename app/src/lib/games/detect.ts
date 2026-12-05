import { useSyncExternalStore } from 'react'
import type { Client } from '../../stoat'
import { isTauri } from '../native'
import { getSettings, subscribeSettings } from '../settings'
import { matchGame, toActivity, type Detected } from './index'

/*
  每 15 秒看一眼正在运行的程序，认出游戏就写进自己的 status.activity，游戏关了就清掉。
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

async function listProcesses(): Promise<string[]> {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string[]>('list_processes').catch(() => [])
  }
  // 浏览器里调界面用：window.__procs = ['C:/Games/Stardew Valley/Stardew Valley.exe']
  return import.meta.env.DEV ? ((window as { __procs?: string[] }).__procs ?? []) : []
}

let client: Client | undefined
let sent: string | undefined // 服务器上现在挂着的（name + id），没有就是 undefined

async function push(g: Detected | undefined, since: number | undefined) {
  const c = client
  const me = c?.user
  if (!c || !me) return
  // 隐身的时候服务器不存 activity（也会清掉），不用发；回到在线后下一轮会重新发
  if (me.presence === 'Invisible') { sent = undefined; return }
  const key = g ? g.name + '|' + g.exe : undefined
  if (key === sent) return
  try {
    if (g) await me.edit({ status: { activity: toActivity(g, new Date(since ?? Date.now())) } } as never)
    else await me.edit({ remove: ['StatusActivity'] } as never)
    sent = key
  } catch { /* 服务器不支持（官方后端）或者网络问题，下一轮再试 */ }
}

async function tick() {
  const s = getSettings()
  const procs = await listProcesses()
  const g = s.gameDetect ? await matchGame(procs, s.customGames, s.hiddenGames) : undefined
  const same = g?.name === state.game?.name && g?.exe === state.game?.exe
  const since = same ? state.since : g ? Date.now() : undefined
  set({ procs, game: g, since })
  await push(g, since)
}

/** 关窗口前清掉（最多等 1.5 秒） */
export async function clearActivity() {
  if (!sent) return
  await Promise.race([push(undefined, undefined), new Promise((r) => setTimeout(r, 1500))])
}

/** 登录后开始识别，返回停止函数（退出登录时调用，顺便清掉） */
export function startGameDetect(c: Client) {
  client = c
  sent = undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let busy = false
  let again = false
  const loop = async (): Promise<void> => {
    if (stopped) return
    if (busy) { again = true; return }
    busy = true
    clearTimeout(timer)
    await tick().catch(() => {})
    busy = false
    if (stopped) return
    if (again) { again = false; return loop() }
    timer = setTimeout(loop, EVERY)
  }
  const now = () => { void loop() }
  // 重连后服务器那边已经清掉了，重新发
  const onReady = () => { sent = undefined; const { game, since } = state; void push(game, since) }
  c.on('ready', onReady)
  const unsub = subscribeSettings(() => {
    const s = getSettings()
    const k = JSON.stringify([s.gameDetect, s.customGames, s.hiddenGames])
    if (k !== last) { last = k; now() }
  })
  let last = JSON.stringify([getSettings().gameDetect, getSettings().customGames, getSettings().hiddenGames])
  void loop()
  return () => {
    stopped = true
    clearTimeout(timer)
    unsub()
    c.off('ready', onReady)
    void clearActivity()
    set({ game: undefined, since: undefined })
  }
}

/** 关窗口时先清掉「正在玩」再关（桌面版） */
export function bindCloseClear() {
  if (!isTauri) return () => {}
  let un: (() => void) | undefined
  let dead = false
  import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested(async () => { await clearActivity() }))
    .then((u) => { if (dead) u(); else un = u })
    .catch(() => {})
  return () => { dead = true; un?.() }
}
