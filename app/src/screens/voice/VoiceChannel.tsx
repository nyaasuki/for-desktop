import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { HeadphoneOff, MicOff, Video, Volume2 } from 'lucide-react'
import { useClient } from '../../lib/client'
import { joinVoice, useVoice } from '../../lib/voice/voice'
import { Avatar, Live, clock, cx, soft, spring, useNow } from '../../ui'
import { useVoicePeople, type VoicePerson } from './people'
import { PersonMenu } from './PersonMenu'

/*
  频道列表里的语音频道（原型 B′）：
  - 自己在的频道是一张浮起的卡片，列出所有人，说话的人头像有玫红光环
  - 别人的频道收成一行 + 头像叠排；点开是平的浅框，最多列 5 人，可以加入；不显示说话特效
  - 没人的频道是普通一行，点一下直接加入
*/

function Row({ p, speaking, me }: { p: VoicePerson; speaking: boolean; me?: boolean }) {
  return (
    <motion.div layout="position" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 32 }} exit={{ opacity: 0, height: 0 }} transition={soft}
      className="flex items-center gap-2.5 rounded-[10px] px-2.5 text-[13px]">
      <Avatar id={p.id} name={p.name} src={p.avatar} size={22} speaking={speaking} />
      <span className={cx('min-w-0 flex-1 truncate transition-colors', speaking ? 'text-ink' : 'text-sub', me && 'font-semibold')}>{p.name}</span>
      {(p.micOff || p.deaf) && (
        <span className="flex items-center gap-1.5 text-rose">
          {p.micOff && <span title="麦克风关着"><MicOff size={13} /></span>}
          {p.deaf && <span title="关闭了声音"><HeadphoneOff size={13} /></span>}
        </span>
      )}
      {p.cam && <span title="开着摄像头" className="text-faint"><Video size={13} /></span>}
      {p.live && <Live />}
    </motion.div>
  )
}

function AvatarStack({ ppl }: { ppl: VoicePerson[] }) {
  return (
    <span className="flex items-center">
      {ppl.slice(0, 3).map((p, i) => (
        <span key={p.id} className={cx('relative rounded-full ring-2 ring-shell', i > 0 && '-ml-1.5')}>
          <Avatar id={p.id} name={p.name} src={p.avatar} size={20} />
        </span>
      ))}
      {ppl.length > 3 && <span className="relative -ml-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-edge px-1.5 font-mono text-[10.5px] font-semibold text-sub ring-2 ring-shell">+{ppl.length - 3}</span>}
    </span>
  )
}

export function VoiceChannel({ id, name, serverId, active, onOpen }: { id: string; name: string; serverId: string; active: boolean; onOpen: (view: 'stage' | 'chat') => void }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const mine = v.channelId === id && v.status !== 'idle'
  const server = useVoicePeople(id, serverId)
  const meId = c.user?.id
  // 自己在的频道：自己的麦克风、关闭声音按本机状态显示，比服务器推送快
  const ppl = mine ? server.map((p) => p.id === meId ? { ...p, micOff: !v.micLive, deaf: v.deafened, live: v.sharing, cam: v.camera } : { ...p, micOff: v.micOff.includes(p.id) || p.micOff, live: v.streams.includes(p.id), cam: v.cams.includes(p.id) }) : server
  const busy = ppl.length > 0
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  useEffect(() => { if (!open) setAll(false) }, [open])
  useEffect(() => { if (mine) setOpen(false) }, [mine])
  const now = useNow()
  const start = ppl.length ? Math.min(...ppl.map((p) => p.joinedAt)) : now
  const meta = <span className="font-mono text-[11px] text-faint tabular-nums">{ppl.length} 人 · {clock(now - start)}</span>
  const join = () => { joinVoice(c, id); onOpen('stage') }
  const shown = all ? ppl : ppl.slice(0, 5)

  return (
    <div className={cx('relative mt-1', mine && 'pb-1.5')}>
      {mine && <motion.div layoutId="voice-card" transition={spring} className="raised absolute inset-0 rounded-[14px]" />}
      {!mine && active && <motion.div layoutId="ch-pill" transition={spring} className="raised absolute inset-x-0 top-0 h-9 rounded-xl" />}
      {/* 单击只是看看（有人就展开名单，没人就打开语音页），双击、右键「加入语音」、卡片上的「加入」才进语音 */}
      <motion.button whileTap={{ scale: 0.98 }} onClick={mine ? () => onOpen('stage') : busy ? () => setOpen((o) => !o) : () => onOpen('stage')}
        onDoubleClick={mine ? undefined : join} title={mine ? undefined : '双击加入'}
        className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
          mine ? 'font-semibold text-ink' : busy ? 'text-ink hover:bg-paper/50' : 'text-sub hover:text-ink')}>
        <span className={mine || active ? 'text-rose' : 'text-faint'}><Volume2 size={16} /></span>
        <span className="min-w-0 flex-1 truncate text-left">{name}</span>
        {mine && <span className={cx('font-mono text-[10.5px] transition-colors', active ? 'text-rose-deep' : 'text-faint')}>{v.status === 'connecting' ? '连接中' : v.status === 'reconnecting' ? '重连中' : active ? '通话中' : '打开'}</span>}
        <AnimatePresence initial={false}>
          {!mine && busy && !open && (
            <motion.span key="stack" initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 6 }} transition={soft}>
              <AvatarStack ppl={ppl} />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.button>
      {mine && (
        <div className="relative px-1">
          <div className="-mt-1.5 pb-1 pl-[38px]">{meta}</div>
          <AnimatePresence initial={false}>
            {ppl.map((p) => <PersonMenu key={p.id} id={p.id} name={p.name} disabled={p.id === meId}><Row p={p} me={p.id === meId} speaking={v.speaking.includes(p.id)} /></PersonMenu>)}
          </AnimatePresence>
        </div>
      )}
      <AnimatePresence initial={false}>
        {!mine && busy && open && (
          <motion.div key="flat" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
            <div className="mt-0.5 mb-1.5 ml-[22px] rounded-xl bg-paper/30 p-1 ring-1 ring-edge ring-inset">
              <div className="px-2.5 pt-1 pb-0.5">{meta}</div>
              <AnimatePresence initial={false}>
                {shown.map((p) => <Row key={p.id} p={p} speaking={false} />)}
              </AnimatePresence>
              {!all && ppl.length > 5 && (
                <button onClick={() => setAll(true)} className="flex h-7 w-full items-center rounded-lg px-2.5 font-mono text-[11.5px] text-rose-deep hover:bg-rose/[0.08]">+ 还有 {ppl.length - 5} 人</button>
              )}
              <div className="mt-1 flex gap-1">
                <motion.button whileTap={{ scale: 0.97 }} onClick={() => onOpen('chat')}
                  className="flex h-7 flex-1 items-center justify-center rounded-[9px] text-[12px] font-semibold text-sub hover:bg-black/[0.05]">文字聊天</motion.button>
                <motion.button whileTap={{ scale: 0.97 }} onClick={join}
                  className="flex h-7 flex-[2] items-center justify-center rounded-[9px] bg-rose-soft text-[12px] font-semibold text-rose-deep hover:bg-rose-hover">加入</motion.button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
