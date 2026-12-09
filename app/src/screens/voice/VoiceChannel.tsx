import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { HeadphoneOff, MicOff, Video } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useNav } from '../../lib/nav'
import { useSnapshot } from '../../lib/solid'
import { joinVoice, useVoice } from '../../lib/voice/voice'
import { useBgmAudible } from '../../lib/voice/bgm'
import { useSettings } from '../../lib/settings'
import { Avatar, Live, MusicMark, clock, cx, soft, spring, useNow, Marquee } from '../../ui'
import { inCall, useVoicePeople, type VoicePerson } from './people'
import { PersonMenu } from './PersonMenu'
import { ChannelGlyph } from '../../components/ChannelGlyph'
import { isPrivateChannel } from '../../lib/privateChannel'

/*
  频道列表里的语音频道（原型 B′）：
  - 自己在的频道是一张浮起的卡片，列出所有人，说话的人头像有玫红光环
  - 别人的频道收成一行 + 头像叠排；单击展开平的浅框，最多列 5 人，可以加入；不显示说话特效
  - 没人的频道是普通一行
  单击只展开/收起名单；双击加入并打开语音页（已经在里面就只打开）；右键「加入语音」和浅框里的「加入」不离开当前的文字频道
*/

function Row({ p, speaking, me }: { p: VoicePerson; speaking: boolean; me?: boolean }) {
  // 你在本机关掉了他的背景音乐：音符变灰划一道
  const musicOff = !!useSettings().musicMutes[p.id] && !me
  return (
    <motion.div layout="position" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 32 }} exit={{ opacity: 0, height: 0 }} transition={soft}
      className="flex items-center gap-2.5 rounded-[10px] px-2.5 text-[13px]">
      <Avatar id={p.id} name={p.name} src={p.avatar} size={22} speaking={speaking} />
      {/* 名字放不下时来回慢慢滚（和通话卡上的频道名同一个 Marquee：两头各停一下，鼠标放上去暂停，关掉动效时是省略号）。
          图标多的时候名字只剩两三个字，光有省略号认不出是谁 */}
      {/* -ml-1.5 pl-1.5：滚动时左边 6px 的渐隐落在头像和名字之间的空隙里，停在开头时第一个字不发虚，和别的行的名字左边对齐 */}
      <Marquee className={cx('-ml-1.5 flex-1 pl-1.5 transition-colors', speaking ? 'text-ink' : 'text-sub', me && 'font-semibold')}>{p.name}</Marquee>
      {/* 小图标排成一组（间距 6）：关掉的（麦克风、声音，玫红）在前，在发的（摄像头、背景音乐）在后；LIVE 单独放最右。
          图标都是 14：行高 32，差 18 是偶数，100% 缩放下落在整像素上（原来 13 会偏半个像素发虚） */}
      {(p.micOff || p.deaf || p.cam || p.music) && (
        <span className="flex shrink-0 items-center gap-1.5">
          {p.micOff && <span title="麦克风关着" className="flex text-rose"><MicOff size={14} /></span>}
          {p.deaf && <span title="关闭了声音" className="flex text-rose"><HeadphoneOff size={14} /></span>}
          {p.cam && <span title="开着摄像头" className="flex text-faint"><Video size={14} /></span>}
          {p.music && <span title={musicOff ? '在放背景音乐（你没在听）' : '正在放背景音乐'} className="flex"><MusicMark size={14} off={musicOff} /></span>}
        </span>
      )}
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

export function VoiceChannel({ id, name, serverId, active }: { id: string; name: string; serverId: string; active: boolean; }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const bgmOn = useBgmAudible()
  const mine = v.channelId === id && v.status !== 'idle'
  const server = useVoicePeople(id, serverId)
  const meId = c.user?.id
  // 自己在的频道：自己的麦克风、关闭声音按本机状态显示，比服务器推送快
  const ppl = mine ? inCall(server, v, meId, bgmOn) : server
  const busy = ppl.length > 0
  // 语音频道里也能发文字：有没看过的消息时名字加粗，和文字频道一样（只有 @ 我才算进任务栏提醒数）；自己在里面时另加小点
  const unread = useSnapshot(() => { const ch = c.channels.get(id); return !!ch && ch.unread && !ch.muted }, [id])
  const priv = useSnapshot(() => isPrivateChannel(c.channels.get(id)), [id])
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  useEffect(() => { if (!open) setAll(false) }, [open])
  useEffect(() => { if (mine) setOpen(false) }, [mine])
  const now = useNow()
  const start = ppl.length ? Math.min(...ppl.map((p) => p.joinedAt)) : now
  const meta = <span className="font-mono text-[11px] text-faint tabular-nums">{ppl.length} 人 · {clock(now - start)}</span>
  const join = () => { void joinVoice(c, id) }
  const nav = useNav()
  const enter = () => { if (!mine) join(); nav.openChannel(serverId, id, 'stage') }
  const shown = all ? ppl : ppl.slice(0, 5)

  return (
    <div className={cx('relative mt-1', (mine || (busy && open)) && 'pb-1.5')}>
      {mine && <motion.div layoutId="voice-card" transition={spring} className="raised shallow absolute inset-0 rounded-[14px]" />}
      {/* 没加入时展开名单：和加入后同一张卡片的样子，只是底下多一个「加入」 */}
      <AnimatePresence initial={false}>
        {!mine && busy && open && <motion.div key="peek-card" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={soft} className="raised shallow absolute inset-0 rounded-[14px]" />}
      </AnimatePresence>
      {!mine && active && !(busy && open) && <motion.div layoutId="ch-pill" transition={spring} className="raised shallow absolute inset-x-0 top-0 h-9 rounded-xl" />}
      {/* 单击只展开/收起名单；双击加入并打开语音页；右键「加入语音」、浅框里的「加入」只进语音，留在原来的页面 */}
      <motion.button whileTap={{ scale: 0.98 }} onClick={!mine && busy ? () => setOpen((o) => !o) : undefined}
        onDoubleClick={enter} title={mine ? '双击打开语音页' : '双击加入并打开语音页'}
        className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[14px] transition-colors',
          mine || unread ? 'font-semibold text-ink' : busy ? (open ? 'font-semibold text-ink' : 'text-ink hover:bg-paper/50') : 'text-sub hover:text-ink')}>
        <ChannelGlyph className={mine || active ? 'text-rose' : 'text-faint'} kind="voice" size={16} locked={priv} />
        <span className="min-w-0 flex-1 truncate text-left">{name}</span>
        {/* 自己在这个频道里时名字本来就加粗，有没看过的文字消息另加一个小点 */}
        {mine && unread && <span title="有未读消息" className="size-2 shrink-0 rounded-full bg-rose" />}
        {mine && <span className={cx('font-mono text-[10.5px] transition-colors', active ? 'text-rose-deep' : 'text-faint')}>{v.status === 'connecting' ? '连接中' : v.status === 'reconnecting' ? '重连中' : active ? '通话中' : '打开'}</span>}
        {!mine && busy && open && <span className="font-mono text-[10.5px] text-faint">未加入</span>}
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
          <motion.div key="flat" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="relative overflow-hidden px-1">
            <div className="-mt-1.5 pb-1 pl-[38px]">{meta}</div>
            <AnimatePresence initial={false}>
              {shown.map((p) => <Row key={p.id} p={p} speaking={false} />)}
            </AnimatePresence>
            {!all && ppl.length > 5 && (
              <button onClick={() => setAll(true)} className="flex h-7 w-full items-center rounded-lg px-2.5 font-mono text-[11.5px] text-rose-deep hover:bg-rose/[0.08]">+ 还有 {ppl.length - 5} 人</button>
            )}
            <div className="mt-1 flex px-1.5">
              <motion.button whileTap={{ scale: 0.97 }} onClick={join}
                className="flex h-8 flex-1 items-center justify-center rounded-[10px] bg-rose-soft text-[12.5px] font-semibold text-rose-deep hover:bg-rose-hover">加入</motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
