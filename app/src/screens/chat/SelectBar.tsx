import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Trash2, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { Confirm } from '../server/dialogs'
import { spring } from '../../ui'
import { selectedIds, stopSelect, useSelectedCount } from './select'
import { isTouch } from '../../lib/layout'

/*
  选消息时代替输入框的操作条：已选几条、删除、取消（Esc）。
  批量删除接口一次最多 100 条，而且只收一周以内的消息；更早的一条条删。
*/

const WEEK = 7 * 24 * 3600 * 1000
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** ULID 前 10 位是毫秒时间 */
const ulidTime = (id: string) => [...id.slice(0, 10)].reduce((t, ch) => t * 32 + B32.indexOf(ch.toUpperCase()), 0)

export function SelectBar({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const n = useSelectedCount()
  const [ask, setAsk] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !ask && !progress) { e.preventDefault(); stopSelect() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [ask, progress])

  const ids = selectedIds()
  const cutoff = Date.now() - WEEK + 60_000
  const old = ids.filter((id) => ulidTime(id) < cutoff).length

  const remove = async () => {
    const ch = c.channels.get(channelId)
    if (!ch) return
    const all = selectedIds()
    const recent = all.filter((id) => ulidTime(id) >= cutoff)
    const older = all.filter((id) => ulidTime(id) < cutoff)
    setErr('')
    let done = 0
    try {
      for (let i = 0; i < recent.length; i += 100) {
        const chunk = recent.slice(i, i + 100)
        setProgress(`${done} / ${all.length}`)
        if (chunk.length === 1) await c.messages.get(chunk[0])?.delete()
        else await ch.deleteMessages(chunk)
        done += chunk.length
      }
      for (const id of older) {
        setProgress(`${done} / ${all.length}`)
        await c.api.delete(`/channels/${channelId as ''}/messages/${id as ''}` as never)
        done++
      }
      stopSelect()
    } catch (e) {
      setErr(`删到第 ${done} 条时失败：${errorText(e)}`)
    } finally {
      setProgress(null)
    }
  }

  return (
    <div className="shrink-0 px-4 pt-1 pb-4">
      <div className="raised flex items-center gap-3 rounded-[20px] py-2 pr-2 pl-4" role="toolbar" aria-label="批量操作">
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[14px] font-bold">已选 <span className="font-mono text-rose-deep">{n}</span> 条消息</div>
          <div className="truncate text-[12px] text-faint">{err ? <span className="text-rose-deep">{err}</span> : progress ? `正在删除 ${progress}…` : (isTouch() ? '点消息选中或取消' : '点消息选中或取消，按住 Shift 点可以选一段；Esc 退出')}</div>
        </div>
        <button onClick={stopSelect} disabled={!!progress} className="flex h-9 items-center gap-1.5 rounded-[11px] px-3 text-[13px] font-semibold text-sub hover:bg-black/[0.05] hover:text-ink disabled:opacity-50"><X size={15} />取消</button>
        <motion.button whileTap={{ scale: 0.95 }} transition={spring} onClick={() => setAsk(true)} disabled={!n || !!progress}
          className="flex h-9 items-center gap-1.5 rounded-[11px] bg-rose px-4 text-[13px] font-bold text-white hover:brightness-105 disabled:opacity-50"><Trash2 size={15} />删除</motion.button>
      </div>
      <Confirm open={ask} setOpen={setAsk} title={`删除这 ${n} 条消息？`} action="删除"
        desc={<>删了就找不回来了。{old > 0 && <>其中 {old} 条超过一周，要一条条删，会慢一点。</>}</>}
        onConfirm={async () => { void remove() }} />
    </div>
  )
}
