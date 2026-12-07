import { AnimatePresence, motion } from 'motion/react'
import { Phone, PhoneOff } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useNav } from '../../lib/nav'
import { useSnapshot } from '../../lib/solid'
import { acceptCall, dismissCall, useIncoming } from '../../lib/voice/ring'
import { useVoice } from '../../lib/voice/voice'
import { Avatar, cx, soft, spring } from '../../ui'
import { useBackClose } from '../../lib/backstack'
import { useSyncExternalStore } from 'react'
import { usePhone } from '../../lib/layout'

/* 来电卡：右上角弹出，头像带波纹；接听 = 进这个私信的通话并打开私信，拒绝 = 本机不再响。手机上是整屏来电 */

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
  const phone = usePhone()
  // 手机上返回键 = 拒绝（本机不再响）
  useBackClose(phone && !!call, dismissCall)
  // 横屏这类矮屏幕：头像变小、往上挪，名字不被挤掉
  const short = useSyncExternalStore((f) => { addEventListener('resize', f); return () => removeEventListener('resize', f) }, () => innerHeight < 520)

  if (phone) return (
    <AnimatePresence>
      {call && info && (
        <motion.div key={call.at} role="alertdialog" aria-label="来电" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
          className={cx('fixed inset-x-0 top-0 z-[60] flex h-[var(--app-h,100dvh)] flex-col items-center bg-surface pr-[calc(env(safe-area-inset-right)+24px)] pl-[calc(env(safe-area-inset-left)+24px)]', short ? 'pt-[calc(env(safe-area-inset-top)+16px)] pb-[calc(env(safe-area-inset-bottom)+16px)]' : 'pt-[calc(env(safe-area-inset-top)+12vh)] pb-[calc(env(safe-area-inset-bottom)+40px)]')}>
          <div className="dots-rose pointer-events-none absolute inset-x-0 top-0 h-[60%] opacity-15 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
          <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} transition={spring} className="relative shrink-0"><Avatar id={call.from} name={info.name} src={info.avatar} size={short ? 64 : 112} speaking /></motion.div>
          <div className={cx('relative max-w-full shrink-0 truncate font-bold', short ? 'mt-2 text-[19px]' : 'mt-5 text-[24px]')}>{info.name}</div>
          <div className="relative mt-1 max-w-full shrink-0 truncate text-[14px] text-sub">{info.group ? `在「${info.group}」发起了通话` : '语音来电…'}</div>
          {busy && <div className="relative mt-2 text-[13px] text-faint">接听会离开现在的通话</div>}
          <div className="flex-1" />
          <div className="relative flex w-full max-w-[300px] justify-between">
            <div className="flex flex-col items-center gap-2">
              <motion.button whileTap={{ scale: 0.92 }} transition={spring} onClick={dismissCall} aria-label="拒绝" className="grid size-16 place-items-center rounded-full bg-rose text-white"><PhoneOff size={28} /></motion.button>
              <span className="text-[13px] text-sub">拒绝</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <motion.button whileTap={{ scale: 0.92 }} transition={spring} onClick={() => { nav.openDm(call.channelId); acceptCall(c) }} aria-label="接听" className="grid size-16 place-items-center rounded-full bg-mint text-white"><Phone size={28} /></motion.button>
              <span className="text-[13px] text-sub">接听</span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )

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
