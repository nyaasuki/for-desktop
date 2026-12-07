import { useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { AudioLines, ChevronDown, ChevronRight, Ellipsis, HeadphoneOff, Headphones, Mic, MicOff, PhoneOff, Settings2, SwitchCamera, TriangleAlert, Volume2, X } from 'lucide-react'
import { useClient } from '../../lib/client'
import { noDfn, setSettings, useSettings } from '../../lib/settings'
import { useTouch } from '../../lib/layout'
import { useSnapshot } from '../../lib/solid'
import { clearVoiceError, joinVoice, leaveVoice, micAnalyser, toggleDeafen, toggleMute, useVoice } from '../../lib/voice/voice'
import { useWatchRequest } from '../../lib/voice/watch'
import { wakeLockSupported } from '../../lib/voice/wakeLock'
import { Sheet, SheetRow } from '../../components/Sheet'
import { Switch } from '../../components/form'
import { Avatar, DotWave, Key, Roll, clock, cx, spring, useNow } from '../../ui'
import { useVoicePeople } from '../voice/people'
import { StageChat } from '../voice/StageChat'
import { CamKey, Tile } from '../voice/VoiceStage'

/*
  手机上的语音（见设计方案「3·语音通话」）：
  - PhoneVoiceStage：整页语音画面。左上角向下箭头收起（通话继续），成员两列平铺，有人共享屏幕 / 开摄像头时画面放大在最上面；
    底部五个大按钮：静音、关闭声音、摄像头、更多（通话选项面板）、挂断。手机不共享自己的屏幕。
  - PhoneCallBar：在语音里时列表页底部的通话小条，点左边回到语音画面，右边静音和挂断。
  - PhoneCallStrip：在别的聊天页时顶上一条绿色细条，点了回到通话。
*/

/** 现在通话的频道：名字、所在服务器、人数 */
function useCall() {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const ch = useSnapshot(() => {
    const x = v.channelId ? c.channels.get(v.channelId) : undefined
    return x ? { id: x.id, name: x.type === 'DirectMessage' ? (x.recipient?.displayName ?? '私信') : x.name, server: x.type === 'DirectMessage' ? '私信通话' : x.type === 'Group' ? '群通话' : x.server?.name } : null
  }, [v.channelId])
  return { v, ch: v.status !== 'idle' ? ch : null }
}

function stateOf(v: ReturnType<typeof useVoice>, now: number) {
  return v.status === 'connected' ? { text: `已连接${v.since ? ` · ${clock(now - v.since)}` : ''}`, cls: 'text-mint', dot: 'bg-mint' }
    : v.status === 'reconnecting' ? { text: '重连中…', cls: 'text-warn', dot: 'bg-amber' }
    : { text: '连接中…', cls: 'text-faint', dot: 'bg-faint' }
}

export function PhoneCallBar({ onOpen }: { onOpen: (channelId: string) => void }) {
  const { v, ch } = useCall()
  const now = useNow()
  const off = v.muted || v.deafened
  const st = stateOf(v, now)
  return (
    <AnimatePresence initial={false}>
      {ch ? (
        <motion.div key="bar" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 36 }} className="shrink-0 overflow-hidden">
          <div className="px-2 pt-2">
            <div className="raised flex items-center gap-1.5 rounded-[20px] p-1.5">
              <button onClick={() => onOpen(ch.id)} aria-label="回到通话" className="lcd flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-[14px] px-2.5 text-left">
                <span className="w-[44px] shrink-0 overflow-hidden"><DotWave live={v.micLive} source={micAnalyser} cols={6} /></span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[14px] font-semibold">{ch.name}</span>
                  <span className={cx('flex items-center gap-1 font-mono text-[11px]', st.cls)}><span className={cx('size-1.5 shrink-0 rounded-full', st.dot)} /><span className="truncate">{st.text}</span></span>
                </span>
              </button>
              <Key tip={false} label={off ? '取消静音' : '静音'} on={off} led={off} onClick={toggleMute} size={44}>{off ? <MicOff size={20} /> : <Mic size={20} />}</Key>
              <Key tip={false} label="断开" tone="rose" onClick={leaveVoice} size={44}><PhoneOff size={20} /></Key>
            </div>
            <CallNote />
          </div>
        </motion.div>
      ) : v.error ? (
        <motion.div key="err" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="shrink-0 overflow-hidden px-2 pt-2">
          <div className="raised flex items-start gap-2 rounded-[16px] p-3 text-[13px] text-rose-deep">
            <TriangleAlert size={16} className="mt-px shrink-0" /><span className="min-w-0 flex-1">{v.error}</span>
            <button aria-label="知道了" onClick={clearVoiceError} className="-m-2 grid size-9 shrink-0 place-items-center text-faint"><X size={16} /></button>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

/** 通话里的错误或提示（自动重新连上了），一行 */
function CallNote() {
  const v = useVoice()
  const text = v.error ?? v.notice
  if (!text) return null
  return (
    <div className={cx('flex items-start gap-1.5 px-2 pt-1.5 text-[12.5px]', v.error ? 'text-rose-deep' : 'text-mint')}>
      {v.error && <TriangleAlert size={14} className="mt-px shrink-0" />}<span className="min-w-0 flex-1">{text}</span>
      <button aria-label="知道了" onClick={clearVoiceError} className="-my-2 -mr-2 grid size-8 shrink-0 place-items-center text-faint"><X size={14} /></button>
    </div>
  )
}

export function PhoneCallStrip({ channelId, onOpen }: { channelId: string; onOpen: (channelId: string) => void }) {
  const { v, ch } = useCall()
  const now = useNow()
  const show = !!ch && ch.id !== channelId
  // 没在通话里、语音出了错（接听失败、被移出、断线）：同一个位置显示一行红字
  const err = !ch && v.error
  return (
    <AnimatePresence initial={false}>
      {err && (
        <motion.div key="err" initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.18 }} className="shrink-0 overflow-hidden bg-rose-soft">
          <div className="flex items-start gap-2 py-2 pr-1 pl-4 text-[13px] text-rose-deep">
            <TriangleAlert size={16} className="mt-px shrink-0" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{v.error}</span>
            <button aria-label="知道了" onClick={clearVoiceError} className="-my-2 grid size-9 shrink-0 place-items-center"><X size={16} /></button>
          </div>
        </motion.div>
      )}
      {show && (
        <motion.button key="strip" initial={{ height: 0 }} animate={{ height: 36 }} exit={{ height: 0 }} transition={{ duration: 0.18 }}
          onClick={() => onOpen(ch.id)} className={cx('flex w-full shrink-0 items-center gap-2 overflow-hidden px-4 text-left text-[13px] font-semibold text-white', v.status === 'reconnecting' ? 'bg-amber' : 'bg-mint')}>
          <Volume2 size={16} className="shrink-0" />
          <span className="min-w-0 truncate">{ch.name}</span>
          <span className="shrink-0 font-mono font-normal opacity-85">{v.status === 'connected' && v.since ? clock(now - v.since) : v.status === 'reconnecting' ? '重连中' : '连接中'}</span>
          <span className="flex-1" />
          <span className="flex shrink-0 items-center opacity-90">回到通话<ChevronRight size={16} /></span>
        </motion.button>
      )}
    </AnimatePresence>
  )
}

export function PhoneVoiceStage({ channelId, serverId, onBack, onChat, openSettings }: {
  channelId: string; serverId?: string; onBack: () => void; onChat: () => void; openSettings: () => void
}) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const now = useNow()
  const meId = c.user?.id ?? ''
  const name = useSnapshot(() => c.channels.get(channelId)?.name ?? '', [channelId])
  const otherName = useSnapshot(() => (v.channelId && v.channelId !== channelId ? c.channels.get(v.channelId)?.name : undefined), [v.channelId, channelId])
  const joined = v.channelId === channelId && v.status !== 'idle'
  const server = useVoicePeople(channelId, serverId)
  const ppl = joined ? server.map((p) => p.id === meId ? { ...p, micOff: !v.micLive, deaf: v.deafened, live: v.sharing, cam: v.camera } : { ...p, micOff: v.micOff.includes(p.id) || p.micOff, live: v.streams.includes(p.id), cam: v.cams.includes(p.id) }) : server
  const start = ppl.length ? Math.min(...ppl.map((p) => p.joinedAt)) : now
  const streamers = joined ? ppl.filter((p) => v.streams.includes(p.id)).map((p) => p.id) : []
  const visual = joined ? ppl.filter((p) => p.live || p.cam).map((p) => p.id) : []
  const [focus, setFocus] = useState<string | null>(null)
  useEffect(() => { if (focus && !visual.includes(focus)) setFocus(streamers[0] ?? null) }, [visual.join(), focus]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!focus && streamers.length) setFocus(streamers.find((id) => id !== meId) ?? streamers[0]) }, [streamers.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  useWatchRequest(visual, setFocus)
  const fp = ppl.find((p) => p.id === focus)
  const others = ppl.filter((p) => p.id !== focus)
  const [more, setMore] = useState(false)
  const off = v.muted || v.deafened
  const st = stateOf(v, now)

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <header className="shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center gap-1 pr-2 pl-1">
          <button aria-label="收起语音画面" onClick={onBack} className="grid size-11 shrink-0 place-items-center text-sub"><ChevronDown size={26} /></button>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[17px] font-bold">{name}</div>
            <div className="flex items-center gap-1 font-mono text-[11.5px] tabular-nums">
              {joined ? <><span className={cx('size-1.5 shrink-0 rounded-full', st.dot)} /><span className={cx('truncate', st.cls)}>{st.text.replace(/ · .*/, '')}</span></> : <span className="text-faint">没加入</span>}
              <span className="shrink-0 text-faint"> · <Roll value={ppl.length} /> 人{ppl.length ? ` · ${clock(now - start)}` : ''}</span>
            </div>
          </div>
          <StageChat channelId={channelId} onChat={onChat} />
        </div>
      </header>

      {!joined ? (
        <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-4">
          <div className="lcd relative flex w-full max-w-[420px] flex-col items-center overflow-hidden rounded-[24px] px-5 py-8">
            <div className="dots-rose absolute inset-0 opacity-15" />
            <div className="relative flex -space-x-2">
              {ppl.slice(0, 5).map((p) => <span key={p.id} className="rounded-full ring-[3px] ring-field"><Avatar id={p.id} name={p.name} src={p.avatar} size={44} /></span>)}
              {!ppl.length && <span className="grid size-12 place-items-center rounded-full bg-rose-soft text-rose"><Volume2 size={22} /></span>}
            </div>
            <div className="relative mt-4 max-w-full text-center text-[15px] font-bold [overflow-wrap:anywhere]">{ppl.length ? `${ppl.slice(0, 3).map((p) => p.name).join('、')}${ppl.length > 3 ? ` 等 ${ppl.length} 人` : ''}在聊` : '现在没人'}</div>
            {otherName && <div className="relative mt-1 max-w-full truncate text-[13px] text-sub">加入后会离开「{otherName}」</div>}
            {v.error && v.status === 'idle' && (
              <div className="relative mt-3 flex max-w-full items-start gap-1.5 text-[13px] text-rose-deep">
                <TriangleAlert size={16} className="mt-px shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{v.error}</span>
                <button aria-label="知道了" onClick={clearVoiceError} className="-my-2 -mr-2 grid size-9 shrink-0 place-items-center text-faint"><X size={16} /></button>
              </div>
            )}
            <motion.button whileTap={{ scale: 0.96 }} transition={spring} onClick={() => joinVoice(c, channelId)} disabled={v.status === 'connecting'}
              className="relative mt-5 flex h-12 items-center gap-2 rounded-[15px] bg-rose px-7 text-[15px] font-bold text-white disabled:opacity-60">
              <Volume2 size={20} />{v.status === 'connecting' && v.channelId === channelId ? '连接中…' : '加入语音'}
            </motion.button>
          </div>
        </div>
      ) : (
        <LayoutGroup>
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain px-3 pb-2">
            {fp && (
              <div className="relative aspect-video max-h-[calc(var(--app-h,100dvh)-190px)] w-full shrink-0">
                <Tile p={fp} me={fp.id === meId} speaking={v.speaking.includes(fp.id)} live={streamers.includes(fp.id)} focused onClick={() => setFocus(null)} />
              </div>
            )}
            {/* 三行以内铺满整页，再多就固定高度往下滚 */}
            <div className={cx('grid grid-cols-2 gap-2.5', !fp && others.length <= 6 && 'min-h-0 flex-1')}
              style={{ gridAutoRows: fp ? '128px' : others.length <= 6 ? 'minmax(128px, 1fr)' : '150px' }}>
              {others.map((p) => <Tile key={p.id} p={p} me={p.id === meId} speaking={v.speaking.includes(p.id)} live={streamers.includes(p.id)} onClick={visual.includes(p.id) ? () => setFocus(p.id) : undefined} />)}
            </div>
          </div>
        </LayoutGroup>
      )}

      {joined && (
        <div className="shrink-0 px-3 pb-[calc(env(safe-area-inset-bottom)+10px)]">
          <CallHint />
          <div className="raised flex items-center justify-between gap-1 rounded-[22px] p-2">
            <Key tip={false} label={off ? '取消静音' : '静音'} on={off} led={off} onClick={toggleMute} size={48}>{off ? <MicOff size={22} /> : <Mic size={22} />}</Key>
            <Key tip={false} label={v.deafened ? '开启声音' : '关闭声音'} on={v.deafened} led={v.deafened} onClick={toggleDeafen} size={48}>{v.deafened ? <HeadphoneOff size={22} /> : <Headphones size={22} />}</Key>
            <CamKey size={48} icon={22} />
            <Key tip={false} label="通话选项" on={more} onClick={() => setMore(true)} size={48}><Ellipsis size={22} /></Key>
            <motion.button whileTap={{ scale: 0.94 }} transition={spring} onClick={leaveVoice} aria-label="断开"
              className="grid h-12 w-14 shrink-0 place-items-center rounded-[15px] bg-rose text-white"><PhoneOff size={22} /></motion.button>
          </div>
        </div>
      )}
      <CallOptions open={more} onClose={() => setMore(false)} openSettings={() => { setMore(false); openSettings() }} />
    </main>
  )
}

/** 控制栏上面一行小字：出错 / 自动重连上了；平时写降噪方式和屏幕常亮 */
function CallHint() {
  const v = useVoice()
  const s = useSettings()
  const touch = useTouch()
  const text = v.error ?? v.notice
  if (text) {
    return (
      <div className={cx('mb-2 flex items-start gap-1.5 px-1 text-[12.5px]', v.error ? 'text-rose-deep' : 'text-mint')}>
        {v.error && <TriangleAlert size={14} className="mt-px shrink-0" />}<span className="min-w-0 flex-1">{text}</span>
        <button aria-label="知道了" onClick={clearVoiceError} className="-my-2 -mr-1 grid size-8 shrink-0 place-items-center text-faint"><X size={14} /></button>
      </div>
    )
  }
  const nr = s.noise === 'off' ? '降噪关闭' : s.noise === 'browser' ? '系统降噪' : v.dfn === 'failed' ? 'DeepFilterNet 没启动' : 'DeepFilterNet 降噪'
  // 屏幕常亮只在手指设备的浏览器上申请（见 lib/voice/wakeLock.ts）
  const bits = [!v.canSpeak ? '只能听' : nr, wakeLockSupported && touch ? '屏幕保持常亮' : '']
  return <div className="mb-2 truncate text-center font-mono text-[11px] text-faint">{bits.filter(Boolean).join(' · ')}</div>
}

/** 「⋯」通话选项：降噪开关、切换摄像头、自己的麦克风音量、语音和视频设置 */
function CallOptions({ open, onClose, openSettings }: { open: boolean; onClose: () => void; openSettings: () => void }) {
  const s = useSettings()
  const v = useVoice()
  const [cams, setCams] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    if (!open) return
    navigator.mediaDevices?.enumerateDevices().then((d) => setCams(d.filter((x) => x.kind === 'videoinput'))).catch(() => {})
  }, [open, v.camera])
  // 换到下一个摄像头（手机上一般就是前后两个）
  const flip = () => {
    if (cams.length < 2) return
    const i = cams.findIndex((d) => d.deviceId === s.camId)
    setSettings({ camId: cams[(i + 1) % cams.length].deviceId })
  }
  const nr = s.noise !== 'off'
  return (
    <Sheet open={open} onClose={onClose} label="通话选项">
      <div className="px-5 pb-1 text-[17px] font-bold">通话选项</div>
      <label className="mx-3 flex min-h-[52px] items-center gap-3.5 rounded-[14px] px-3">
        <span className="grid size-6 shrink-0 place-items-center text-sub"><AudioLines size={20} /></span>
        <span className="min-w-0 flex-1 leading-tight"><span className="block text-[15px]">降噪</span><span className="block truncate text-[12px] text-faint">{s.noise === 'deepfilter' ? 'DeepFilterNet' : noDfn ? '用手机系统自带的降噪' : '浏览器自带的降噪'}</span></span>
        <Switch on={nr} set={(x) => setSettings({ noise: x ? (noDfn ? 'browser' : 'deepfilter') : 'off' })} label="降噪" />
      </label>
      {v.camera && cams.length > 1 && <SheetRow icon={<SwitchCamera size={20} />} onClick={flip}>切换摄像头</SheetRow>}
      <div className="mx-3 flex min-h-[52px] items-center gap-3.5 rounded-[14px] px-3">
        <span className="grid size-6 shrink-0 place-items-center text-sub"><Mic size={20} /></span>
        <span className="shrink-0 text-[15px]">我的麦克风音量</span>
        <input type="range" aria-label="我的麦克风音量" min={0} max={2} step={0.05} value={s.inputVolume} onChange={(e) => setSettings({ inputVolume: +e.target.value })}
          className="h-1.5 min-w-0 flex-1 accent-[var(--color-rose)]" />
        <span className="w-11 shrink-0 text-right font-mono text-[12px] text-faint tabular-nums">{Math.round(s.inputVolume * 100)}%</span>
      </div>
      <SheetRow icon={<Settings2 size={20} />} onClick={openSettings} right={<ChevronRight size={18} className="shrink-0 text-faint" />}>语音和视频设置</SheetRow>
    </Sheet>
  )
}
