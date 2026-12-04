import { useEffect, useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import {
  AudioLines, Headphones, HeadphoneOff, Maximize2, MessageCircle, Mic, MicOff, MonitorUp, MonitorX, PhoneOff, Users, Video, VideoOff, Volume2,
} from 'lucide-react'
import { person } from './data'
import { DotTwinkle } from './DotTwinkle'
import { Avatar, DotWave, Key, Live, Roll, clock, cx, scene, soft, spring, streamFrame } from './ui'

/*
  语音通话画面：
  - 成员平铺成卡片，说话的人头像出波纹
  - 有人在直播时，直播画面放大在上面，其他人排成一行在下面；点卡片切换谁放大
  - 底部一条控制栏：静音、关闭声音、摄像头、共享屏幕、降噪、断开
*/

type Props = {
  name: string; ppl: string[]; start: number; speaking: Set<string>
  muted: boolean; setMuted: (v: boolean) => void; deaf: boolean; setDeaf: (v: boolean) => void
  sharing: boolean; setSharing: (v: boolean) => void
  onLeave: () => void; onChat: () => void; showMembers: boolean; setShowMembers: (v: boolean) => void
}

/** 直播画面：先用点阵闪烁占位，加载完淡入 */
function Stream({ who, big }: { who: string; big?: boolean }) {
  const [ready, setReady] = useState(false)
  useEffect(() => { setReady(false); const t = setTimeout(() => setReady(true), big ? 1100 : 700); return () => clearTimeout(t) }, [who, big])
  const src = who === 'me' ? scene('desktop-share') : streamFrame()
  return (
    <div className="absolute inset-0">
      <AnimatePresence>
        {!ready && (
          <motion.div key="l" className="absolute inset-0 bg-[#fbfaf8]" exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
            <DotTwinkle className="absolute inset-0 size-full" />
            <span className="lcd absolute bottom-3 left-3 rounded-lg px-2 py-1 font-mono text-[10.5px] text-sub">正在连接画面…</span>
          </motion.div>
        )}
      </AnimatePresence>
      {ready && (
        <motion.img src={src} alt="" draggable={false} className="absolute inset-0 size-full object-cover"
          initial={{ opacity: 0, filter: 'blur(10px)', scale: 1.03 }} animate={{ opacity: 1, filter: 'blur(0px)', scale: 1 }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }} />
      )}
    </div>
  )
}

function Tile({ id, speaking, muted, deaf, live, focused, compact, onClick }: {
  id: string; speaking: boolean; muted?: boolean; deaf?: boolean; live?: boolean; focused?: boolean; compact?: boolean; onClick?: () => void
}) {
  const p = person(id)
  const showStream = live && focused
  return (
    <motion.button layout layoutId={'tile-' + id} transition={soft} onClick={onClick}
      className={cx('group overflow-hidden rounded-[22px] text-left',
        showStream ? 'bg-[#2f2c2a]' : 'lcd', compact ? 'relative h-[112px] w-[176px] shrink-0' : focused ? 'absolute inset-0' : 'relative size-full',
        speaking && !showStream && 'ring-2 ring-rose/70')}>
      {showStream ? <Stream who={id} big={!compact} /> : (
        <div className="absolute inset-0 grid place-items-center">
          <Avatar p={p} size={compact ? 44 : 76} speaking={speaking} />
        </div>
      )}
      {/* 直播中但没放大时：右上角小预览 */}
      {live && !focused && (
        <div className="absolute top-2.5 right-2.5 h-[44px] w-[72px] overflow-hidden rounded-lg ring-1 ring-black/10">
          <img src={id === 'me' ? scene('desktop-share') : streamFrame()} alt="" className="size-full object-cover" />
        </div>
      )}
      <div className="absolute inset-x-2.5 bottom-2.5 flex items-center gap-1.5">
        <span className={cx('flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-semibold', showStream ? 'bg-black/45 text-white backdrop-blur' : 'bg-white/80 text-ink')}>
          {p.name}
          {muted && <MicOff size={12} className="text-rose" />}
          {deaf && <HeadphoneOff size={12} className="text-rose" />}
        </span>
        {live && <span className="rounded-md bg-white/90 px-0.5 py-0.5"><Live /></span>}
        {showStream && !compact && <span className="ml-auto rounded-lg bg-black/45 px-2 py-1 font-mono text-[10.5px] text-white/85 backdrop-blur">1080P · 60FPS</span>}
      </div>
      {showStream && !compact && (
        <span className="absolute top-3 right-3 grid size-8 place-items-center rounded-lg bg-black/40 text-white opacity-0 backdrop-blur transition-opacity group-hover:opacity-100">
          <Maximize2 size={15} />
        </span>
      )}
    </motion.button>
  )
}

export function VoiceStage(p: Props) {
  const [nowMs, setNowMs] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNowMs(Date.now()), 1000); return () => clearInterval(t) }, [])
  const [cam, setCam] = useState(false)
  const [nr, setNr] = useState(true)
  const streamers = p.ppl.filter((id) => id === 'yuki' || (id === 'me' && p.sharing))
  const [focus, setFocus] = useState<string | null>(streamers[0] ?? null)
  useEffect(() => { if (focus && !streamers.includes(focus)) setFocus(streamers[0] ?? null) }, [streamers.join(), focus])
  useEffect(() => { if (p.sharing) setFocus('me') }, [p.sharing])
  const others = p.ppl.filter((id) => id !== focus)
  const cols = p.ppl.length <= 1 ? 1 : p.ppl.length <= 4 ? 2 : 3

  return (
    <main className="flex min-w-0 flex-1 flex-col py-2">
      <div className="raised flex min-h-0 flex-1 flex-col rounded-[26px]">
        <header className="flex h-16 shrink-0 items-center gap-3 px-6">
          <div className="grid size-9 place-items-center rounded-xl bg-rose-soft text-rose"><Volume2 size={18} /></div>
          <div className="leading-tight">
            <div className="text-[16px] font-bold">{p.name}</div>
            <div className="font-mono text-[11.5px] text-faint tabular-nums"><Roll value={p.ppl.length} /> 人 · {clock(nowMs - p.start)}</div>
          </div>
          <div className="flex-1" />
          <Key label="打开文字聊天" side="bottom" onClick={p.onChat}><MessageCircle size={16} /></Key>
          <Key label={p.showMembers ? '隐藏成员' : '显示成员'} side="bottom" on={p.showMembers} onClick={() => p.setShowMembers(!p.showMembers)}><Users size={16} /></Key>
        </header>

        <LayoutGroup>
          <div className="flex min-h-0 flex-1 flex-col gap-3 px-5 pb-3">
            {focus ? (
              <>
                <div className="relative min-h-0 flex-1">
                  <Tile id={focus} speaking={p.speaking.has(focus)} live focused muted={focus === 'me' && p.muted} deaf={focus === 'me' && p.deaf} onClick={() => setFocus(null)} />
                </div>
                <div className="flex shrink-0 justify-center gap-3">
                  {others.map((id) => (
                    <Tile key={id} id={id} compact speaking={p.speaking.has(id)} live={streamers.includes(id)} muted={id === 'me' && p.muted} deaf={id === 'me' && p.deaf}
                      onClick={streamers.includes(id) ? () => setFocus(id) : undefined} />
                  ))}
                </div>
              </>
            ) : (
              <div className="grid min-h-0 flex-1 gap-3" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gridAutoRows: '1fr' }}>
                {p.ppl.map((id) => (
                  <Tile key={id} id={id} speaking={p.speaking.has(id)} live={streamers.includes(id)} muted={id === 'me' && p.muted} deaf={id === 'me' && p.deaf}
                    onClick={streamers.includes(id) ? () => setFocus(id) : undefined} />
                ))}
              </div>
            )}
          </div>
        </LayoutGroup>

        {/* 控制栏 */}
        <div className="flex shrink-0 justify-center pb-4">
          <div className="raised flex items-center gap-1.5 rounded-[20px] p-2">
            <div className="lcd mr-1 flex h-10 items-center gap-2 rounded-[13px] px-3">
              <DotWave live={!p.muted && p.speaking.has('me')} cols={14} />
            </div>
            <Key label={p.muted ? '取消静音' : '静音'} on={p.muted} led={p.muted} onClick={() => p.setMuted(!p.muted)} size={40}>{p.muted ? <MicOff size={18} /> : <Mic size={18} />}</Key>
            <Key label={p.deaf ? '开启声音' : '关闭声音'} on={p.deaf} led={p.deaf} onClick={() => p.setDeaf(!p.deaf)} size={40}>{p.deaf ? <HeadphoneOff size={18} /> : <Headphones size={18} />}</Key>
            <Key label={cam ? '关闭摄像头' : '开启摄像头'} on={cam} onClick={() => setCam(!cam)} size={40}>{cam ? <Video size={18} /> : <VideoOff size={18} />}</Key>
            <Key label={p.sharing ? '停止共享' : '共享屏幕'} on={p.sharing} led={p.sharing} onClick={() => p.setSharing(!p.sharing)} size={40}>{p.sharing ? <MonitorX size={18} /> : <MonitorUp size={18} />}</Key>
            <Key label={nr ? '降噪：DeepFilterNet' : '降噪已关闭'} on={nr} onClick={() => setNr(!nr)} size={40}><AudioLines size={18} /></Key>
            <span className="mx-1 h-6 w-px bg-[#e3e0db]" />
            <motion.button whileTap={{ scale: 0.95 }} transition={spring} onClick={p.onLeave}
              className="flex h-10 items-center gap-2 rounded-[12px] bg-rose px-4 text-[13.5px] font-semibold text-white hover:brightness-105">
              <PhoneOff size={17} />断开
            </motion.button>
          </div>
        </div>
      </div>
    </main>
  )
}
