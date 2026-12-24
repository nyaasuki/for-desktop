import { useEffect, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Users, X } from 'lucide-react'
import { errorText, useClient } from '../../lib/client'
import { fetchInvite, openInvite, usePendingInvite } from '../../lib/invite'
import { useNav } from '../../lib/nav'
import { useSnapshot } from '../../lib/solid'
import { cx } from '../../ui'
import type { ServerPublicInvite } from '../../stoat'
import { useBackClose } from '../../lib/backstack'

/*
  邀请卡：消息里有邀请链接时显示在下面（服务器图标、名字、人数、进哪个频道），一键加入；
  已经在这个服务器里就是「打开」。点消息里的邀请链接弹出同样的卡片（InviteJoin，挂在 Shell）。
*/

type State = { loading: true } | { loading: false; inv: ServerPublicInvite | null }

function useInvite(code: string): State {
  const { client } = useClient()
  const [st, setSt] = useState<State>({ loading: true })
  useEffect(() => {
    let live = true
    setSt({ loading: true })
    void fetchInvite(client!, code).then((inv) => { if (live) setSt({ loading: false, inv }) })
    return () => { live = false }
  }, [client, code])
  return st
}

export function InviteCard({ code, onDone, big }: { code: string; onDone?: () => void; big?: boolean }) {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const st = useInvite(code)
  const inv = st.loading ? null : st.inv
  const joined = useSnapshot(() => !!inv && c.servers.has(inv.serverId), [inv?.serverId])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const go = async () => {
    if (!inv) return
    setBusy(true); setErr('')
    try {
      const s = await inv.join()
      const ch = c.channels.get(inv.channelId) ? inv.channelId : s.channels.find((x) => !x.isVoice)?.id
      if (ch) nav.openChannel(s.id, ch, 'chat')
      onDone?.()
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  const icon = inv?.serverIcon?.createFileURL()
  const banner = big ? inv?.serverBanner?.createFileURL() : undefined
  return (
    <div className={cx('raised relative overflow-hidden rounded-[18px]', big ? 'w-full' : 'mt-1.5 w-[min(400px,100%)]')}>
      {banner && <img src={banner} alt="" className="h-24 w-full object-cover" />}
      <div className="p-3.5">
        <div className="font-mono text-[10.5px] tracking-wider text-faint">{inv ? `${inv.userName} 邀请你加入` : '服务器邀请'}</div>
        <div className="mt-2 flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-[15px] bg-rose-soft text-[18px] font-bold text-rose-deep ring-1 ring-black/[0.06]">
            {icon ? <img src={icon} alt="" className="size-full object-cover" /> : inv ? [...inv.serverName][0] : '?'}
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[15px] font-bold">{st.loading ? '正在查看邀请…' : inv ? inv.serverName : '邀请无效或已过期'}</div>
            {inv && <div className="mt-1 flex items-center gap-2 font-mono text-[11.5px] text-faint"><Users size={12} className="shrink-0" /><span className="min-w-0 truncate">{inv.memberCount} 位成员 · #{inv.channelName}</span></div>}
          </div>
          {inv && (
            <button onClick={go} disabled={busy}
              className={cx('h-9 shrink-0 rounded-[11px] px-4 text-[13px] font-bold disabled:opacity-60', joined ? 'well text-ink' : 'bg-mint text-white hover:brightness-105')}>
              {busy ? '请稍等…' : joined ? '打开' : '加入'}
            </button>
          )}
        </div>
        {err && <div className="mt-2 text-[12px] font-semibold text-rose-deep">{err}</div>}
      </div>
    </div>
  )
}

/** 点了消息里的邀请链接弹出来的窗口 */
export function InviteJoin() {
  const code = usePendingInvite()
  useBackClose(!!code, () => openInvite(null))
  return (
    <Dialog.Root open={!!code} onOpenChange={(v) => { if (!v) openInvite(null) }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-scrim/45 backdrop-blur-[4px] transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="dlg-center z-40 w-[420px] max-w-[calc(100%-24px)] outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">服务器邀请</Dialog.Title>
          {code && <InviteCard code={code} big onDone={() => openInvite(null)} />}
          <Dialog.Close aria-label="关闭" className="absolute top-2 right-2 grid size-8 place-items-center rounded-[10px] bg-card/80 text-sub hover:text-ink"><X size={16} /></Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
