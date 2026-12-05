import { useEffect, useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Ban, Check, ChevronRight, Clock, Copy, Flag, MessageCircle, Pencil, Shield, UserMinus } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useNav } from '../../lib/nav'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import { Confirm, Field, FormDialog, copyText, input } from './dialogs'
import { menuItem, menuPopup } from './NotifyMenu'
import { allowed } from './perms'
import { openReport } from '../Report'

/*
  服务器成员的右键菜单（右边成员栏）：发私信、复制 ID、改昵称、身份组、禁言、踢出、封禁。
  只能管比自己身份组低的人（所有者谁都能管）；自己的昵称有「修改昵称」权限就能改。
*/

const TIMEOUTS: [string, number][] = [['60 秒', 60], ['5 分钟', 300], ['10 分钟', 600], ['1 小时', 3600], ['1 天', 86400], ['1 周', 604800]]

export const timeoutText = (d: Date) => {
  const today = new Date().toDateString() === d.toDateString()
  return `禁言到 ${today ? '' : `${d.getMonth() + 1}月${d.getDate()}日 `}${d.toTimeString().slice(0, 5)}`
}

function Sub({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <ContextMenu.SubmenuRoot>
      <ContextMenu.SubmenuTrigger className={menuItem}>{icon}<span className="flex-1">{label}</span><ChevronRight size={14} className="text-faint" /></ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner className="z-50 outline-none" sideOffset={6} alignOffset={-6}>
          <ContextMenu.Popup className={cx(menuPopup, 'max-h-[60vh] overflow-y-auto')}>{children}</ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>
  )
}

export function MemberMenu({ serverId, userId, children }: { serverId: string; userId: string; children: ReactNode }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const p = useSnapshot(() => {
    const s = c.servers.get(serverId)
    const m = c.serverMembers.getByKey({ server: serverId, user: userId })
    if (!s || !m) return null
    const me = c.user?.id
    const self = userId === me
    const iOwn = s.ownerId === me
    // 对方排名比我低（数字大）才能管；所有者不能被管
    const below = userId !== s.ownerId && (iOwn || m.ranking > (s.member?.ranking ?? Infinity))
    const myRank = iOwn ? -Infinity : s.member?.ranking ?? Infinity
    const timeout = m.timeout && m.timeout > new Date() ? m.timeout : undefined
    return {
      name: m.displayName ?? '成员', nick: m.nickname ?? '', self, timeout,
      roles: m.roles ?? [],
      assignable: allowed(s, ['AssignRoles']) && (below || (self && iOwn)) ? s.orderedRoles.filter((r) => iOwn || (r.rank ?? 0) > myRank).map((r) => ({ id: r.id, name: r.name, colour: r.colour ?? '#8a847e' })) : [],
      nickname: self ? allowed(s, ['ChangeNickname', 'ManageNicknames']) : below && allowed(s, ['ManageNicknames']),
      mute: !self && below && allowed(s, ['TimeoutMembers']),
      kick: !self && below && allowed(s, ['KickMembers']),
      ban: !self && below && allowed(s, ['BanMembers']),
    }
  }, [serverId, userId])
  const [dlg, setDlg] = useState<'' | 'nick' | 'kick' | 'ban'>('')
  const [nick, setNick] = useState('')
  const [reason, setReason] = useState('')
  useEffect(() => { if (dlg === 'nick') setNick(p?.nick ?? ''); if (dlg === 'ban') setReason('') }, [dlg]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return <>{children}</>
  const member = () => c.serverMembers.getByKey({ server: serverId, user: userId })!
  const setRoles = (roles: string[]) => member().edit(roles.length ? { roles } : { remove: ['Roles'] }).catch(() => {})
  const set = (k: typeof dlg) => (v: boolean) => setDlg(v ? k : '')
  const manage = p.nickname || p.assignable.length > 0 || p.mute
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Positioner className="z-50 outline-none">
            <ContextMenu.Popup className={menuPopup}>
              <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{p.name}{p.timeout && ` · ${timeoutText(p.timeout)}`}</div>
              {!p.self && <ContextMenu.Item onClick={async () => { const u = c.users.get(userId); if (u) nav.openDm((await u.openDM()).id) }} className={menuItem}><MessageCircle size={15} />发私信</ContextMenu.Item>}
              <ContextMenu.Item onClick={() => copyText(userId)} className={menuItem}><Copy size={15} />复制用户 ID</ContextMenu.Item>
              {!p.self && <ContextMenu.Item onClick={() => openReport({ type: 'User', id: userId })} className={menuItem}><Flag size={15} />举报用户</ContextMenu.Item>}
              {manage && <div className="my-1 h-px bg-[#ebe8e3]" />}
              {p.nickname && <ContextMenu.Item onClick={() => setDlg('nick')} className={menuItem}><Pencil size={15} />{p.self ? '改我在这里的昵称' : '改昵称'}</ContextMenu.Item>}
              {p.assignable.length > 0 && (
                <Sub label="身份组" icon={<Shield size={15} />}>
                  {p.assignable.map((r) => {
                    const on = p.roles.includes(r.id)
                    return (
                      <ContextMenu.CheckboxItem key={r.id} checked={on} closeOnClick={false} onCheckedChange={(v) => setRoles(v ? [...p.roles, r.id] : p.roles.filter((x) => x !== r.id))} className={menuItem}>
                        <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.colour }} />
                        <span className="min-w-0 flex-1 truncate">{r.name}</span>
                        <ContextMenu.CheckboxItemIndicator><Check size={14} /></ContextMenu.CheckboxItemIndicator>
                      </ContextMenu.CheckboxItem>
                    )
                  })}
                </Sub>
              )}
              {p.mute && (p.timeout
                ? <ContextMenu.Item onClick={() => member().removeTimeout().catch(() => {})} className={menuItem}><Clock size={15} />解除禁言</ContextMenu.Item>
                : (
                  <Sub label="禁言" icon={<Clock size={15} />}>
                    {TIMEOUTS.map(([label, sec]) => <ContextMenu.Item key={label} onClick={() => member().setTimeout(new Date(Date.now() + sec * 1000).toISOString()).catch(() => {})} className={menuItem}>{label}</ContextMenu.Item>)}
                  </Sub>
                ))}
              {(p.kick || p.ban) && <div className="my-1 h-px bg-[#ebe8e3]" />}
              {p.kick && <ContextMenu.Item onClick={() => setDlg('kick')} className={cx(menuItem, 'text-rose-deep')}><UserMinus size={15} />踢出</ContextMenu.Item>}
              {p.ban && <ContextMenu.Item onClick={() => setDlg('ban')} className={cx(menuItem, 'text-rose-deep')}><Ban size={15} />封禁</ContextMenu.Item>}
            </ContextMenu.Popup>
          </ContextMenu.Positioner>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      <FormDialog open={dlg === 'nick'} setOpen={set('nick')} title={p.self ? '我在这个服务器的昵称' : `给 ${p.name} 改昵称`} action="保存" desc="只在这个服务器里显示，留空就用原来的名字。"
        onSubmit={() => member().edit(nick.trim() ? { nickname: nick.trim() } : { remove: ['Nickname'] })}>
        <Field label="昵称"><input autoFocus value={nick} onChange={(e) => setNick(e.target.value)} maxLength={32} className={input} /></Field>
      </FormDialog>
      <Confirm open={dlg === 'kick'} setOpen={set('kick')} title={`踢出 ${p.name}？`} desc="对方会被移出服务器，之后还能用邀请码重新加入。" action="踢出"
        onConfirm={() => c.servers.get(serverId)!.kickUser(userId)} />
      <Confirm open={dlg === 'ban'} setOpen={set('ban')} title={`封禁 ${p.name}？`} desc="封禁后对方会被移出服务器，也不能再用邀请码加入，直到你解除封禁。" action="封禁"
        onConfirm={() => c.servers.get(serverId)!.banUser(userId, reason.trim() ? { reason: reason.trim() } : {})}>
        <div className="mt-3"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="原因（可以不填）" maxLength={1024} className={input} /></div>
      </Confirm>
    </>
  )
}
