import { useEffect, useState } from 'react'
import { createSignal } from 'solid-js'
import { Flag } from 'lucide-react'
import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { cx } from '../ui'
import { FormDialog, input } from './server/dialogs'

/*
  举报：消息、用户、服务器。发到 /safety/report，实例管理员在后台（stoat-admin.sh 的举报命令）能看到。
  哪里都能调 openReport()，窗口只在 Shell 里挂一个（ReportHost）。
*/

export type ReportTarget = { type: 'Message'; id: string } | { type: 'User'; id: string; messageId?: string } | { type: 'Server'; id: string }

const [target, setTarget] = createSignal<ReportTarget | null>(null)
export const openReport = (t: ReportTarget) => setTarget(t)

const CONTENT_REASONS: [string, string][] = [
  ['SpamAbuse', '刷屏、滥用'], ['UnsolicitedSpam', '垃圾广告'], ['ScamsFraud', '诈骗'], ['Harassment', '骚扰、辱骂'],
  ['Malware', '病毒、恶意链接'], ['IllegalPornography', '色情内容'], ['ExtremeViolence', '血腥暴力'], ['PromotesHarm', '鼓励自残或伤害他人'],
  ['Raid', '组织刷屏攻击'], ['Illegal', '其他违法内容'], ['NoneSpecified', '其他'],
]
const USER_REASONS: [string, string][] = [
  ['SpamAbuse', '刷屏、滥用'], ['UnsolicitedSpam', '垃圾广告'], ['InappropriateProfile', '资料（头像、名字、简介）不当'],
  ['Impersonation', '冒充别人'], ['BanEvasion', '换号躲封禁'], ['Underage', '未成年'], ['NoneSpecified', '其他'],
]
const WHAT = { Message: '消息', User: '用户', Server: '服务器' }

export function ReportHost() {
  const { client } = useClient()
  const c = client!
  const t = useSnapshot(() => target())
  const [reason, setReason] = useState('')
  const [extra, setExtra] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => { if (t) { setReason(''); setExtra('') } }, [t])
  const preview = useSnapshot(() => {
    const x = target()
    if (!x) return ''
    if (x.type === 'Message') { const m = c.messages.get(x.id); return m ? `${m.author?.displayName ?? m.username ?? ''}：${(m.content ?? '').slice(0, 120) || '（附件）'}` : '' }
    if (x.type === 'User') return c.users.get(x.id)?.displayName ?? ''
    return c.servers.get(x.id)?.name ?? ''
  })
  const reasons = t?.type === 'User' ? USER_REASONS : CONTENT_REASONS
  const close = () => setTarget(null)
  return (
    <>
    <FormDialog open={done} setOpen={setDone} title="已经收到" action="好" onSubmit={async () => {}}
      desc="谢谢你告诉我们。管理员会看这条举报，处理结果不会单独通知你。">
      <div />
    </FormDialog>
    <FormDialog open={!!t} setOpen={(v) => { if (!v) close() }} title={`举报${t ? WHAT[t.type] : ''}`} action="举报" disabled={!reason}
      desc="举报会发给这个服务器（实例）的管理员，对方不会知道是谁举报的。"
      onSubmit={async () => {
        if (!t) return
        const content = t.type === 'User' ? { type: 'User', id: t.id, report_reason: reason, ...(t.messageId ? { message_id: t.messageId } : {}) } : { type: t.type, id: t.id, report_reason: reason }
        await c.api.post('/safety/report' as never, { content, ...(extra.trim() ? { additional_context: extra.trim() } : {}) } as never)
        setDone(true)
      }}>
      {preview && <div className="lcd mb-3 flex items-start gap-2 rounded-[12px] px-3 py-2 text-[13px] text-sub"><Flag size={14} className="mt-0.5 shrink-0 text-rose" /><span className="line-clamp-3 break-all">{preview}</span></div>}
      <div role="radiogroup" aria-label="原因" className="grid grid-cols-2 gap-1.5">
        {reasons.map(([v, label]) => (
          <button key={v} type="button" role="radio" aria-checked={reason === v} onClick={() => setReason(v)}
            className={cx('rounded-[11px] px-3 py-2 text-left text-[13px] ring-1 transition-colors', reason === v ? 'bg-rose-soft font-semibold text-rose-deep ring-[#f0b7c6]' : 'ring-[#e3e0db] hover:bg-black/[0.03]')}>{label}</button>
        ))}
      </div>
      <textarea value={extra} onChange={(e) => setExtra(e.target.value)} rows={3} maxLength={1000} placeholder="补充说明（可以不填）"
        className={cx(input, 'mt-3 h-auto resize-none py-2 text-[13.5px] leading-relaxed')} />
    </FormDialog>
    </>
  )
}
