import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { Ellipsis, HeadphoneOff, Headphones, Info, Mic, MicOff, MonitorUp, MonitorX, Music2, PhoneOff, TriangleAlert, X } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSettings } from '../../lib/settings'
import { useSnapshot } from '../../lib/solid'
import { clearVoiceError, leaveVoice, micAnalyser, toggleDeafen, toggleMute, toggleShare, useVoice } from '../../lib/voice/voice'
import { bgmAnalyser, toggleBgm, useBgm } from '../../lib/voice/bgm'
import { isWeb } from '../../lib/native'
import { DotWave, Key, Marquee, Roll, clock, cx, soft, useNow } from '../../ui'
import { MicPop, RIGHT_CLICK_HINT, SpeakerPop, usePopOpen } from './AudioPop'
import { BgmPop, MorePop } from './MorePop'
import { SOFT_LONG, SOFT_SHORT, SoftBadge } from './SoftBadge'

/* 左下角的通话卡：连接状态、降噪状态、自己的声音波形、频道名，下面一排静音 / 关闭声音 / 背景音乐 / 共享屏幕 / 断开。
   静音、关闭声音、背景音乐三个键：左键是开关，右键打开设备 / 音量面板。
   设置里打开了「通话里显示摄像头」时，共享屏幕换成「⋯ 更多」（摄像头、共享屏幕） */

export function VoiceCard({ onOpen, openSettings }: { onOpen: (channelId: string) => void; openSettings?: () => void }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const s = useSettings()
  const now = useNow()
  const bgm = useBgm()
  const [bgmOpen, setBgmOpen] = useState(false)
  const popOpen = usePopOpen()
  const ch = useSnapshot(() => {
    const x = v.channelId ? c.channels.get(v.channelId) : undefined
    return x ? { name: x.type === 'DirectMessage' ? (x.recipient?.displayName ?? '私信') : x.name, server: x.type === 'DirectMessage' ? '私信通话' : x.type === 'Group' ? '群通话' : x.server?.name, count: x.voiceParticipants.size } : null
  }, [v.channelId])
  const on = v.status !== 'idle' && ch

  const state = v.status === 'connected' ? { text: '已连接', cls: 'text-mint', dot: 'bg-mint' }
    : v.status === 'reconnecting' ? { text: '重连中', cls: 'text-warn', dot: 'bg-amber' }
    : { text: '连接中', cls: 'text-faint', dot: 'bg-faint' }
  // 右上角的小字。DFN 的一直分上下两行；其余的平时一行，放不下才在两段之间折行。
  // 每段最多 3 个汉字或 5 个字母：第二行夹在点阵右边，只有 48px 宽
  const nr = s.noise === 'off' ? ['降噪', '关闭'] : s.noise === 'browser' ? ['系统', '降噪']
    : v.dfn === 'loading' ? ['DFN', '加载中'] : v.dfn === 'failed' ? ['DFN', '失败'] : ['DFN', '48kHz']
  const micText = v.deafened ? ['已关闭', '声音'] : v.muted ? ['已静音'] : !v.canSpeak ? ['只能听'] : s.ptt ? [v.talking ? '正在' : '按住', '说话'] : null
  const corner = micText ?? nr
  const isDfn = corner[0] === 'DFN'

  return (
    <AnimatePresence initial={false}>
      {on ? (
        <motion.div key="card" initial={{ opacity: 0, y: 20, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, y: 20, height: 0 }} transition={soft} className="shrink-0">
          <div className="raised rounded-[20px] p-2.5">
            <button onClick={() => v.channelId && onOpen(v.channelId)} className="lcd block w-full rounded-[14px] px-3 py-2.5 text-left">
              {/* 左边：状态和通话时长、点阵；右边：降噪 / 麦克风状态，第二行用点阵右边的空位，卡片不变高。
                  通话上百小时、最小字号 12px 的内核（10.5px 的字会被放大）都放得下 */}
              <div className="flex justify-between gap-2">
                <div className="shrink-0">
                  <div className={cx('mb-2 flex items-center gap-1.5 font-mono text-[10.5px] whitespace-nowrap', state.cls)}><span className={cx('size-1.5 animate-pulse rounded-full', state.dot)} />{state.text}{v.since && v.status === 'connected' ? ` · ${clock(now - v.since)}` : ''}</div>
                  <DotWave live={v.micLive} source={micAnalyser} under={bgm.on ? bgmAnalyser : undefined} />
                </div>
                <div className={cx('min-w-0 flex-1 text-right font-mono text-[10.5px]', isDfn && v.dfn === 'failed' ? 'text-rose-deep' : 'text-faint')}>
                  {corner.map((part) => <span key={part} className={cx('whitespace-nowrap', isDfn ? 'block' : 'inline-block')}>{part}</span>)}
                </div>
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <Marquee className="text-[13px] font-semibold">{ch.name}{ch.server && <span className="font-normal text-faint"> · {ch.server}</span>}</Marquee>
                <span className="shrink-0 font-mono text-[18px] leading-none font-bold text-rose"><Roll value={ch.count} /><span className="text-[11px]">人</span></span>
              </div>
            </button>
            <div className="mt-2.5 flex justify-between gap-1.5">
              <MicPop openSettings={openSettings} trigger={
                <Key hint={RIGHT_CLICK_HINT} label={v.muted || v.deafened ? '取消静音' : '静音'} on={v.muted || v.deafened} led={v.muted || v.deafened} onClick={toggleMute} size={36}>
                  {v.muted || v.deafened ? <MicOff size={18} /> : <Mic size={18} />}
                </Key>} />
              <SpeakerPop openSettings={openSettings} trigger={
                <Key hint={RIGHT_CLICK_HINT} label={v.deafened ? '开启声音' : '关闭声音'} on={v.deafened} led={v.deafened} onClick={toggleDeafen} size={36}>
                  {v.deafened ? <HeadphoneOff size={18} /> : <Headphones size={18} />}
                </Key>} />
              {/* 背景音乐要桌面版抓别的程序的声音，网页端没有这个按钮 */}
              {!isWeb && <BgmPop open={bgmOpen} setOpen={setBgmOpen} trigger={
                <Key hint="右键：选软件、调音量" label={bgm.on ? '停止背景音乐' : '背景音乐'} on={bgm.on || bgm.starting} led={bgm.on} size={36}
                  onClick={() => { void toggleBgm().then((done) => { if (!done) setBgmOpen(true) }) }}>
                  <Music2 size={18} />
                </Key>} />}
              {s.camera || v.camera ? (
                <MorePop trigger={
                  <Key label={v.sharing && v.shareSoftware ? `更多（${SOFT_SHORT}）` : '更多'} led={!(v.sharing && v.shareSoftware) && (v.camera || v.sharing)} size={36}>
                    <Ellipsis size={18} />
                    {v.sharing && v.shareSoftware && <SoftBadge />}
                  </Key>} />
              ) : (
                <Key label={!v.canVideo && !v.sharing ? '这里不能共享屏幕' : v.sharing ? '停止共享' : '共享屏幕'} detail={v.sharing && v.shareSoftware ? SOFT_LONG : undefined} on={v.sharing} led={v.sharing && !v.shareSoftware}
                  onClick={() => void toggleShare()} size={36} tipOff={popOpen} disabled={!v.canVideo && !v.sharing} className="disabled:opacity-40">
                  {v.sharing ? <MonitorX size={18} /> : <MonitorUp size={18} />}
                  {v.sharing && v.shareSoftware && <SoftBadge />}
                </Key>
              )}
              <Key label="断开" tipOff={popOpen} tone="rose" onClick={leaveVoice} size={36}><PhoneOff size={18} /></Key>
            </div>
            {v.error && <div className="mt-2 flex items-start gap-1.5 px-1 text-[11.5px] text-rose-deep"><TriangleAlert size={13} className="mt-px shrink-0" /><span className="flex-1">{v.error}</span><button aria-label="知道了" onClick={clearVoiceError}><X size={13} /></button></div>}
            {/* 普通提示（不是出错）：共享窗口等超时自动停了、通话断开后自动重连上了 */}
            {!v.error && v.notice && <div className="mt-2 flex items-start gap-1.5 px-1 text-[11.5px] text-sub"><Info size={13} className="mt-px shrink-0 text-faint" /><span className="min-w-0 flex-1">{v.notice}</span><button aria-label="知道了" onClick={clearVoiceError} className="text-faint hover:text-ink"><X size={13} /></button></div>}
          </div>
        </motion.div>
      ) : v.error ? (
        <motion.div key="err" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={soft}
          className="raised flex shrink-0 items-start gap-2 rounded-[16px] p-3 text-[12.5px] text-rose-deep">
          <TriangleAlert size={15} className="mt-px shrink-0" />
          <span className="flex-1">{v.error}</span>
          <button aria-label="知道了" onClick={clearVoiceError} className="text-faint hover:text-ink"><X size={14} /></button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
