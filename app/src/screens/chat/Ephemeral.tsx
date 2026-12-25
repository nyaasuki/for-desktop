import { motion, useReducedMotion } from 'motion/react'
import { ClipboardList, Eye, MousePointerClick, SquareSlash } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { Markdown } from '../../lib/markdown'
import { dismiss, type Ephemeral } from '../../lib/ephemeral'
import { useCompact } from '../../lib/settings'
import { Avatar, cx, spring } from '../../ui'
import { EmbedView, clock, type Embed } from './Message'

/*
  「仅你可见」的一条：机器人对斜杠命令的私密回复、机器人主动发来的私密提醒、还在等回应的命令。
  只在本机，不能回复、回应、置顶，不算未读；底部「忽略」去掉它。
  总是显示机器人本来的名字和头像（服务器不允许私密消息换名字）。
*/
export function EphemeralItem({ e }: { e: Ephemeral }) {
  const { client } = useClient()
  const c = client!
  const reduce = useReducedMotion()
  const compact = useCompact()
  const bot = useSnapshot(() => {
    const u = c.users.get(e.bot)
    const mu = e.message?.user
    const autumn = c.configuration?.features.autumn.url
    return {
      name: u?.displayName ?? mu?.display_name ?? mu?.username ?? '机器人',
      avatar: u?.avatar ? u.avatarURL : mu?.avatar && autumn ? `${autumn}/avatars/${mu.avatar._id}` : undefined,
    }
  }, [e.bot, e.message])
  const at = new Date(decodeTime(e.id))
  const embeds: Embed[] = (e.message?.embeds ?? []).filter((x) => x.title || x.description)
    .map((x) => ({ t: 'site', url: x.url, title: x.title, desc: x.description, colour: x.colour, large: false }))

  return (
    <motion.div data-ephemeral={e.kind} initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="group relative mt-2 rounded-2xl px-4 pt-1.5 pb-1 transition-colors hover:bg-paper/45">
      {e.command && (
        <div className={cx('mb-1 flex h-5 min-w-0 items-center gap-1.5 text-[12.5px] text-faint', compact ? 'pl-[42px]' : 'pl-[52px]')}>
          {e.ikind === 'component' ? <MousePointerClick size={13} className="shrink-0" /> : e.ikind === 'modal' ? <ClipboardList size={13} className="shrink-0" /> : <SquareSlash size={13} className="shrink-0" />}
          <span className="shrink-0">{e.ikind === 'component' ? '你点了' : e.ikind === 'modal' ? '你提交了' : '你使用了'}</span>
          <span className="min-w-0 truncate font-semibold text-sub">{e.ikind === 'command' || !e.ikind ? '/' + e.command : e.command}</span>
        </div>
      )}
      <div className="flex gap-3.5">
        <div className="pt-0.5"><Avatar id={e.bot} name={bot.name} src={bot.avatar} size={compact ? 28 : 38} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex h-5 min-w-0 items-center gap-2">
            <span className="truncate text-[14px] leading-5 font-bold text-ink">{bot.name}</span>
            <span className="shrink-0 rounded-md bg-blue-soft px-1.5 font-mono text-[10px] font-bold text-blue">BOT</span>
            <span className="shrink-0 font-mono text-[10.5px] leading-none text-faint">{clock(at)}</span>
          </div>
          <div className="mt-0.5">
            {(e.kind === 'pending' || e.kind === 'deferred') && (
              <div className="flex items-center gap-2 text-[14px] leading-relaxed text-faint">
                <span className="flex gap-[3px]">
                  {[0, 1, 2].map((i) => <motion.i key={i} className="block size-[4px] rounded-full bg-faint" animate={{ opacity: [0.25, 1, 0.25] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />)}
                </span>
                {e.kind === 'deferred' ? `${bot.name} 正在处理…` : `正在等 ${bot.name} 回应…`}
              </div>
            )}
            {e.kind === 'timeout' && <div className="text-[14px] leading-relaxed text-sub">机器人没有回应，可能出了问题，过一会儿再试。</div>}
            {e.kind === 'message' && (
              <>
                {e.message?.content && <div className="msg-text leading-relaxed text-text"><Markdown text={e.message.content} /></div>}
                {embeds.map((x, i) => <EmbedView key={i} e={x} />)}
              </>
            )}
          </div>
          {e.kind !== 'pending' && e.kind !== 'deferred' && (
            <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-faint">
              <Eye size={13} className="shrink-0" />
              <span>仅你可见</span>
              <span aria-hidden>·</span>
              <button onClick={() => dismiss(e.id)} className="font-semibold text-link hover:underline">忽略</button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  )
}

/** ULID 前 10 位是毫秒时间 */
function decodeTime(id: string) {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let t = 0
  for (const ch of id.slice(0, 10).toUpperCase()) t = t * 32 + Math.max(0, A.indexOf(ch))
  return t
}
