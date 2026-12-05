import { useSyncExternalStore } from 'react'
import type { Client } from '../../stoat'
import { getVoice, joinVoice, subscribeVoice } from './voice'
import { show } from '../notify'

/*
  私信、群聊来电。
  有人在私信或群里发起通话（第一个人进去）时，服务器给其他人发 VoiceCallUpdate（ended: false）；
  最后一个人离开时再发一次 ended: true。收到前者就响铃、弹来电卡和系统通知，
  接听、拒绝、对方挂断、自己已经在这个通话里、或者 30 秒没人理，铃声都会停。
*/

export type Incoming = { channelId: string; from: string; at: number }

let incoming: Incoming | null = null
const subs = new Set<() => void>()
function set(v: Incoming | null) { incoming = v; subs.forEach((f) => f()) }

export function useIncoming() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => incoming)
}

/* ---------- 铃声：两声「嘟」，每 2.4 秒一次，WebAudio 现合成 ---------- */

let ctx: AudioContext | undefined
let loop: ReturnType<typeof setInterval> | undefined
let timeout: ReturnType<typeof setTimeout> | undefined

function beep() {
  try {
    ctx ??= new AudioContext()
    const t0 = ctx.currentTime + 0.02
    ;[0, 0.45].forEach((d) => {
      const t = t0 + d
      ;[587, 740].forEach((f) => {
        const o = ctx!.createOscillator(), g = ctx!.createGain()
        o.type = 'sine'; o.frequency.value = f
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(0.05, t + 0.02)
        g.gain.setValueAtTime(0.05, t + 0.3)
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4)
        o.connect(g).connect(ctx!.destination)
        o.start(t); o.stop(t + 0.42)
      })
    })
  } catch { /* 没有声卡也不影响 */ }
}

function startRing() {
  stopRing()
  beep()
  loop = setInterval(beep, 2400)
  timeout = setTimeout(() => dismissCall(), 30_000)
}

function stopRing() {
  clearInterval(loop); loop = undefined
  clearTimeout(timeout); timeout = undefined
}

/* ---------- 接听、拒绝 ---------- */

/** 拒绝 / 忽略：只是本机不再响，对方那边不会知道 */
export function dismissCall() {
  stopRing()
  set(null)
}

export function acceptCall(c: Client) {
  const x = incoming
  dismissCall()
  if (x) void joinVoice(c, x.channelId)
}

/** 演示和测试用：假装有人打进来 */
export function fakeIncoming(channelId: string, from: string) {
  set({ channelId, from, at: Date.now() })
  startRing()
}

type CallEvent = { type: 'VoiceCallUpdate'; initiator_id: string; channel_id: string; started_at?: string | null; ended: boolean }

export function bindRinging(c: Client) {
  const onEvent = (e: { type: string }) => {
    if (e.type !== 'VoiceCallUpdate') return
    const ev = e as CallEvent
    if (ev.ended) {
      if (incoming?.channelId === ev.channel_id) dismissCall()
      return
    }
    const me = c.user?.id
    if (!me || ev.initiator_id === me) return
    const v = getVoice()
    if (v.channelId === ev.channel_id && v.status !== 'idle') return
    const ch = c.channels.get(ev.channel_id)
    if (!ch || ch.muted) return
    // 在忙（已经在别的通话里）也提示，只是接听会离开那边
    set({ channelId: ev.channel_id, from: ev.initiator_id, at: Date.now() })
    startRing()
    const who = c.users.get(ev.initiator_id)?.displayName ?? '有人'
    void show(ch.type === 'Group' ? `${who} 在「${ch.name}」发起了通话` : `${who} 给你打电话`, '点这里打开 Stoat 接听', { cid: ev.channel_id })
  }
  // 自己已经进了这个通话（比如在别的设备上接了，或点了私信里的「加入」），铃声停
  const offVoice = subscribeVoice(() => {
    const v = getVoice()
    if (incoming && v.channelId === incoming.channelId && v.status !== 'idle') dismissCall()
  })
  c.events.on('event', onEvent as never)
  return () => {
    c.events.off('event', onEvent as never)
    offVoice()
    dismissCall()
  }
}
