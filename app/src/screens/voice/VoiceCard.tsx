import { AnimatePresence, motion } from 'motion/react'
import { HeadphoneOff, Headphones, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, TriangleAlert, X } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSettings } from '../../lib/settings'
import { useSnapshot } from '../../lib/solid'
import { clearVoiceError, leaveVoice, micAnalyser, toggleDeafen, toggleMute, toggleShare, useVoice } from '../../lib/voice/voice'
import { DotWave, Key, Marquee, Roll, clock, cx, soft, useNow } from '../../ui'
import { CamKey } from './VoiceStage'
import { MicPop, SpeakerPop } from './AudioPop'

/* 左下角的通话卡：连接状态、降噪状态、自己的声音波形、频道名，下面一排静音 / 关闭声音 / 摄像头 / 共享 / 断开 */

export function VoiceCard({ onOpen, openSettings }: { onOpen: (channelId: string) => void; openSettings?: () => void }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const s = useSettings()
  const now = useNow()
  const ch = useSnapshot(() => {
    const x = v.channelId ? c.channels.get(v.channelId) : undefined
    return x ? { name: x.type === 'DirectMessage' ? (x.recipient?.displayName ?? '私信') : x.name, server: x.type === 'DirectMessage' ? '私信通话' : x.type === 'Group' ? '群通话' : x.server?.name, count: x.voiceParticipants.size } : null
  }, [v.channelId])
  const on = v.status !== 'idle' && ch

  const state = v.status === 'connected' ? { text: '已连接', cls: 'text-mint', dot: 'bg-mint' }
    : v.status === 'reconnecting' ? { text: '重连中', cls: 'text-warn', dot: 'bg-amber' }
    : { text: '连接中', cls: 'text-faint', dot: 'bg-faint' }
  const nr = s.noise === 'off' ? '降噪关闭' : s.noise === 'browser' ? '系统降噪'
    : v.dfn === 'loading' ? 'DFN 加载中' : v.dfn === 'failed' ? 'DFN 失败' : 'DFN · 48kHz'
  const micText = v.deafened ? '已关闭声音' : v.muted ? '已静音' : !v.canSpeak ? '只能听' : s.ptt ? (v.talking ? '正在说话' : '按住说话') : null

  return (
    <AnimatePresence initial={false}>
      {on ? (
        <motion.div key="card" initial={{ opacity: 0, y: 20, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, y: 20, height: 0 }} transition={soft} className="shrink-0">
          <div className="raised rounded-[20px] p-2.5">
            <button onClick={() => v.channelId && onOpen(v.channelId)} className="lcd block w-full rounded-[14px] px-3 py-2.5 text-left">
              <div className="mb-2 flex items-center justify-between font-mono text-[10.5px]">
                <span className={cx('flex items-center gap-1.5', state.cls)}><span className={cx('size-1.5 animate-pulse rounded-full', state.dot)} />{state.text}{v.since && v.status === 'connected' ? ` · ${clock(now - v.since)}` : ''}</span>
                <span className={cx(v.dfn === 'failed' ? 'text-rose-deep' : 'text-faint')}>{micText ?? nr}</span>
              </div>
              <DotWave live={v.micLive} source={micAnalyser} />
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <Marquee className="text-[13px] font-semibold">{ch.name}{ch.server && <span className="font-normal text-faint"> · {ch.server}</span>}</Marquee>
                <span className="shrink-0 font-mono text-[18px] leading-none font-bold text-rose"><Roll value={ch.count} /><span className="text-[11px]">人</span></span>
              </div>
            </button>
            <div className="mt-2.5 flex justify-between gap-1.5">
              <MicPop openSettings={openSettings} trigger={
                <Key tip={false} label={v.muted || v.deafened ? '取消静音' : '静音'} on={v.muted || v.deafened} led={v.muted || v.deafened} onClick={toggleMute} size={36}>
                  {v.muted || v.deafened ? <MicOff size={17} /> : <Mic size={17} />}
                </Key>} />
              <SpeakerPop openSettings={openSettings} trigger={
                <Key tip={false} label={v.deafened ? '开启声音' : '关闭声音'} on={v.deafened} led={v.deafened} onClick={toggleDeafen} size={36}>
                  {v.deafened ? <HeadphoneOff size={17} /> : <Headphones size={17} />}
                </Key>} />
              <CamKey size={36} icon={17} />
              <Key label={!v.canVideo && !v.sharing ? '这里不能共享屏幕' : v.sharing ? '停止共享' : '共享屏幕'} on={v.sharing} led={v.sharing} onClick={toggleShare} size={36} disabled={!v.canVideo && !v.sharing} className="disabled:opacity-40">
                {v.sharing ? <MonitorX size={17} /> : <MonitorUp size={17} />}
              </Key>
              <Key label="断开" tone="rose" onClick={leaveVoice} size={36}><PhoneOff size={17} /></Key>
            </div>
            {v.error && <div className="mt-2 flex items-start gap-1.5 px-1 text-[11.5px] text-rose-deep"><TriangleAlert size={13} className="mt-px shrink-0" /><span className="flex-1">{v.error}</span><button aria-label="知道了" onClick={clearVoiceError}><X size={13} /></button></div>}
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
