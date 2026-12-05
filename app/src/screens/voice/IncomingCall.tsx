import { AnimatePresence, motion } from 'motion/react'
import { Phone, PhoneOff } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useNav } from '../../lib/nav'
import { useSnapshot } from '../../lib/solid'
import { acceptCall, dismissCall, useIncoming } from '../../lib/voice/ring'
import { useVoice } from '../../lib/voice/voice'
import { Avatar, soft, spring } from '../../ui'

/* 来电卡：右上角弹出，头像带波纹；接听 = 进这个私信的通话并打开私信，拒绝 = 本机不再响 */

export function IncomingCall() {
  const { client } = useClient()
  const c = client!
  const nav = useNav()
  const call = useIncoming()
  const v = useVoice()
  const info = useSnapshot(() => {
    if (!call) return null
    const ch = c.channels.get(call.channelId)
    const u = c.users.get(call.from)
    return {
      name: u?.displayName ?? '有人', avatar: u?.avatar ? u.avatarURL : undefined,
      group: ch?.type === 'Group' ? ch.name ?? '群聊' : undefined,
    }
  }, [call?.channelId, call?.from])
  const busy = v.status !== 'idle' && v.channelId !== call?.channelId

  return (
    <AnimatePresence>
      {call && info && (
        <motion.div key={call.at} role="alertdialog" aria-label="来电"
          initial={{ opacity: 0, y: -16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -12, scale: 0.97 }} transition={soft}
          className="raised fixed top-12 right-4 z-50 w-[300px] overflow-hidden rounded-[22px] p-3">
          <div className="dots-rose pointer-events-none absolute inset-0 opacity-10" />
          <button className="relative flex w-full items-center gap-3 rounded-[16px] p-1.5 text-left" onClick={() => nav.openDm(call.channelId)}>
            <Avatar id={call.from} name={info.name} src={info.avatar} size={48} speaking />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[15px] font-bold">{info.name}</div>
              <div className="mt-0.5 truncate text-[12.5px] text-sub">{info.group ? `在「${info.group}」发起了通话` : '语音来电…'}</div>
            </div>
          </button>
          {busy && <div className="relative mt-1 px-1.5 text-[11.5px] text-faint">接听会离开现在的通话</div>}
          <div className="relative mt-2.5 flex gap-2">
            <motion.button whileTap={{ scale: 0.96 }} transition={spring} onClick={dismissCall}
              className="well flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[12px] text-[13px] font-semibold text-rose-deep">
              <PhoneOff size={15} />拒绝
            </motion.button>
            <motion.button whileTap={{ scale: 0.96 }} transition={spring} onClick={() => { nav.openDm(call.channelId); acceptCall(c) }}
              className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-mint text-[13px] font-semibold text-white hover:brightness-105">
              <Phone size={15} />接听
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
