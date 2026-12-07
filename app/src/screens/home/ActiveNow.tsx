import { motion } from 'motion/react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { useNav } from '../../lib/nav'
import { joinVoice, useVoice } from '../../lib/voice/voice'
import { ActivityCard } from '../../lib/games/ui'
import { Avatar, Label, Live, MusicMark, clock, cx, soft, useNow } from '../../ui'
import { useVoicePeople } from '../voice/people'
import { ProfilePopover } from '../Profile'
import { useRelations } from './Friends'

/* 好友页右栏「正在进行」：好友在玩什么、哪些语音频道有人 */

export function ActiveNow() {
  const { client } = useClient()
  const c = client!
  const gamers = useRelations().filter((r) => r.rel === 'Friend' && r.activity)
  const rooms = useSnapshot(() => c.channels
    .filter((ch) => !!ch.serverId && ch.isVoice && ch.voiceParticipants.size > 0)
    .map((ch) => ({ id: ch.id, name: ch.name, serverId: ch.serverId, server: ch.server?.name ?? '' })))
  const empty = !gamers.length && !rooms.length
  return (
    // 窄于 1040 放不下第三栏（好友页标题栏要 412 宽），收起来，好友列表不被挤；桌面版最小窗口 940 也收
    <aside aria-label="正在进行" className="w-[268px] shrink-0 overflow-y-auto px-3 pt-3 pb-4 max-[1039.98px]:hidden">
      <Label>正在进行</Label>
      <div className="mt-1 space-y-2.5">
        {gamers.map((p, i) => (
          <motion.div key={p.id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...soft, delay: i * 0.04 }} className="raised rounded-[18px] p-3">
            <div className="mb-2.5 flex items-center gap-2.5">
              <ProfilePopover userId={p.id} side="left"><Avatar id={p.id} name={p.name} src={p.avatar} size={30} presence={p.presence} /></ProfilePopover>
              <div className="min-w-0 flex-1 truncate text-[13px] font-semibold">{p.name}</div>
            </div>
            <ActivityCard a={p.activity!} />
          </motion.div>
        ))}
        {rooms.map((r, i) => <Room key={r.id} {...r} delay={(gamers.length + i) * 0.04} />)}
        {empty && (
          <div className="lcd grid h-36 place-items-center rounded-[18px] px-4 text-center font-mono text-[11.5px] leading-relaxed text-faint">
            现在很安静
          </div>
        )}
      </div>
    </aside>
  )
}

function Room({ id, name, serverId, server, delay }: { id: string; name: string; serverId: string; server: string; delay: number }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const v = useVoice()
  const ppl = useVoicePeople(id, serverId)
  const now = useNow()
  const mine = v.channelId === id && v.status !== 'idle'
  const start = ppl.length ? Math.min(...ppl.map((p) => p.joinedAt)) : now
  return (
    <motion.div initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ ...soft, delay }} className="raised rounded-[18px] p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 truncate text-[13px] leading-5 font-semibold">{name}</div>
        {ppl.some((p) => p.music) && <span title="有人在放背景音乐" className="flex"><MusicMark size={14} /></span>}
        {ppl.some((p) => p.live) && <Live />}
      </div>
      <div className="truncate font-mono text-[10.5px] text-faint tabular-nums">{server} · {ppl.length} 人 · {clock(now - start)}</div>
      <div className="mt-2.5 flex items-center">
        {ppl.slice(0, 5).map((p, i) => (
          <span key={p.id} className={cx('rounded-full ring-2 ring-surface', i > 0 && '-ml-1.5')}><Avatar id={p.id} name={p.name} src={p.avatar} size={26} /></span>
        ))}
        {ppl.length > 5 && <span className="-ml-1.5 grid h-[26px] min-w-[26px] place-items-center rounded-full bg-edge px-1.5 font-mono text-[10.5px] font-semibold text-sub ring-2 ring-surface">+{ppl.length - 5}</span>}
        <motion.button whileTap={{ scale: 0.96 }} onClick={() => { if (!mine) joinVoice(c, id); nav.openChannel(serverId, id, 'stage') }}
          className="ml-auto h-8 rounded-[10px] bg-rose-soft px-3 text-[12.5px] font-semibold text-rose-deep hover:bg-rose-hover">{mine ? '打开' : '加入'}</motion.button>
      </div>
    </motion.div>
  )
}
