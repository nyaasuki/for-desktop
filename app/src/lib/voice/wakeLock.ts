import { isWeb } from '../native'
import { isTouch } from '../layout'
import { getVoice, subscribeVoice } from './voice'

/*
  手机、平板浏览器：通话时屏幕保持常亮（锁屏以后浏览器会停掉麦克风）。
  屏幕常亮锁在页面切到后台时会被系统收走，回到前台再要一次。浏览器不支持就算了。
*/
type Sentinel = { released: boolean; release: () => Promise<void> }
let lock: Sentinel | null = null
let asking = false

const want = () => {
  const s = getVoice().status
  return isWeb && isTouch() && (s === 'connected' || s === 'reconnecting') && document.visibilityState === 'visible'
}

async function sync() {
  const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }).wakeLock
  if (!wl) return
  if (want()) {
    if ((lock && !lock.released) || asking) return
    asking = true
    try { lock = await wl.request('screen') } catch { lock = null } finally { asking = false }
    // 要锁的这段时间里挂断了
    if (!want()) void sync()
  } else if (lock) {
    const l = lock
    lock = null
    void l.release().catch(() => {})
  }
}

/** 通话中屏幕常亮能不能用（语音页上的提示用） */
export const wakeLockSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator

export function bindWakeLock() {
  if (!isWeb) return () => {}
  const off = subscribeVoice(() => void sync())
  const onVis = () => void sync()
  document.addEventListener('visibilitychange', onVis)
  void sync()
  return () => { off(); document.removeEventListener('visibilitychange', onVis); if (lock) { void lock.release().catch(() => {}); lock = null } }
}
