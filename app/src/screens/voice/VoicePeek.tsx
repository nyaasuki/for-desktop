import { useEffect, useState, type RefObject } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronDown, ChevronUp, Volume2 } from 'lucide-react'
import type { Client } from '../../stoat'
import { Avatar, cx, soft } from '../../ui'

/*
  频道列表里有人的语音频道被滚出去了（或者在收起的分类里）：列表上边 / 下边浮出一个小胶囊
  「N 人在语音中」加几个头像，点一下滚过去（收起的分类先展开）。
  频道行要带 data-ch="频道 id"，分类标题带 data-cat="分类 id"。
*/

export type VoiceRoom = { id: string; cat: string; users: string[] }
type Side = { rooms: VoiceRoom[]; count: number }

export function VoicePeek({ c, box, rooms, closed, open }: {
  c: Client
  box: RefObject<HTMLElement | null>
  rooms: VoiceRoom[]
  closed: Record<string, boolean>
  open: (cat: string) => void
}) {
  // 只记哪些频道在上面、哪些在下面；里面有谁、几个人按渲染时最新的 rooms 算，不会显示过期的头像
  const [where, setWhere] = useState<{ up: string[]; down: string[] }>({ up: [], down: [] })
  const side = (ids: string[]): Side => {
    const list = ids.map((id) => rooms.find((r) => r.id === id)).filter((r): r is VoiceRoom => !!r && r.users.length > 0)
    return { rooms: list, count: list.reduce((n, r) => n + r.users.length, 0) }
  }
  const sides = { up: side(where.up), down: side(where.down) }
  const key = rooms.map((r) => r.id).join(',') + '|' + Object.keys(closed).filter((k) => closed[k]).join(',')

  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => {
      const view = el.getBoundingClientRect()
      const up: string[] = [], down: string[] = []
      for (const r of rooms) {
        // 在收起的分类里：按分类标题的位置算；标题也看得到，就当在下面（点一下展开）
        const row = closed[r.cat] ? null : el.querySelector(`[data-ch="${CSS.escape(r.id)}"]`)
        const at = (row ?? el.querySelector(`[data-cat="${CSS.escape(r.cat)}"]`))?.getBoundingClientRect()
        if (!at) continue
        if (row && at.bottom > view.top + 8 && at.top < view.bottom - 8) continue
        if (at.bottom <= view.top + 8) up.push(r.id)
        else down.push(r.id)
      }
      setWhere((w) => (w.up.join() === up.join() && w.down.join() === down.join() ? w : { up, down }))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    // 上面加了、删了频道，语音行会挪位置但容器大小不变：列表内容变了也量一次（合到下一帧）
    let frame = 0
    const mo = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) })
    mo.observe(el, { childList: true, subtree: true })
    // 分类展开、收起有动画，结束后再量一次
    const t = setTimeout(measure, 400)
    return () => { el.removeEventListener('scroll', measure); ro.disconnect(); mo.disconnect(); cancelAnimationFrame(frame); clearTimeout(t) }
  }, [box, key]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = (list: VoiceRoom[], dir: 'up' | 'down') => {
    // 往上找最靠下的那个，往下找最靠上的那个：离得最近
    const r = dir === 'up' ? list[list.length - 1] : list[0]
    if (!r) return
    const scroll = () => box.current?.querySelector(`[data-ch="${CSS.escape(r.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (closed[r.cat]) { open(r.cat); setTimeout(scroll, 320) } else scroll()
  }

  const pill = (s: Side, dir: 'up' | 'down') => {
    const users = s.rooms.flatMap((r) => r.users).slice(0, 3)
    return (
      <motion.button key={dir} onClick={() => go(s.rooms, dir)}
        initial={{ opacity: 0, y: dir === 'up' ? -8 : 8, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: dir === 'up' ? -8 : 8, scale: 0.95 }} transition={soft}
        className={cx('raised absolute left-1/2 z-10 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full pr-1.5 pl-2.5 text-[12px] font-semibold whitespace-nowrap text-mint hover:brightness-[0.98]', dir === 'up' ? 'top-1.5' : 'bottom-1.5')}
        aria-label={`${s.count} 人在语音中，点一下${dir === 'up' ? '往上' : '往下'}找到频道`}>
        {dir === 'up' ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        <Volume2 size={13} />
        <span>{s.count} 人在语音中</span>
        <span className="ml-0.5 flex -space-x-1.5">
          {users.map((id) => {
            const u = c.users.get(id)
            return <span key={id} className="rounded-full ring-2 ring-paper"><Avatar id={id} name={u?.displayName ?? '?'} src={u?.avatar ? u.avatarURL : undefined} size={20} /></span>
          })}
        </span>
      </motion.button>
    )
  }

  return (
    <AnimatePresence>
      {sides.up.count > 0 && pill(sides.up, 'up')}
      {sides.down.count > 0 && pill(sides.down, 'down')}
    </AnimatePresence>
  )
}
