import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { HeadphoneOff, Headphones, Mic, MicOff, MonitorUp, MonitorX, Phone, PhoneOff } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { joinVoice, leaveVoice, toggleDeafen, toggleMute, toggleShare, useVoice } from '../../lib/voice/voice'
import { useWatchRequest } from '../../lib/voice/watch'
import { useBgmAudible } from '../../lib/voice/bgm'
import { Avatar, Key, Live, MusicMark, clock, cx, soft, spring, useNow } from '../../ui'
import { inCall, useVoicePeople, type VoicePerson } from './people'
import { loop } from '../../lib/sounds'
import { getSettings, useSettings } from '../../lib/settings'
import { PersonMenu } from './PersonMenu'
import { CamKey, Tile } from './VoiceStage'
import { SOFT_LONG, SoftBadge } from './SoftBadge'
import { usePhone } from '../../lib/layout'

/*
  私信、群聊里的通话：放在聊天标题下面的一块，消息照样在下面看和发。
  - 有人在通话里、自己没进：头像 + 「加入通话」
  - 自己在通话里：每个人的头像（说话出波纹），对方还没进来时显示「正在呼叫…」；
    有人共享屏幕时上面放大画面，开了摄像头的人画面排在上面一行（点一下放大）；下面一排静音、关闭声音、摄像头、共享屏幕、挂断
*/

export function DmCall({ channelId }: { channelId: string }) {
  const { client } = useClient()
  const c = client!
  const v = useVoice()
  const now = useNow()
  const meId = c.user?.id ?? ''
  const info = useSnapshot(() => {
    const ch = c.channels.get(channelId)
    const others = (ch?.recipientIds ? [...ch.recipientIds] : []).filter((id) => id !== meId)
    return {
      group: ch?.type === 'Group',
      others: others.slice(0, 6).map((id) => { const u = c.users.get(id); return { id, name: u?.displayName ?? '未知用户', avatar: u?.avatar ? u.avatarURL : undefined } }),
      me: { id: meId, name: c.user?.displayName ?? '我', avatar: c.user?.avatar ? c.user.avatarURL : undefined },
    }
  }, [channelId, meId])
  const bgmOn = useBgmAudible()
  const s = useSettings()
  const joined = v.channelId === channelId && v.status !== 'idle'
  const remote = useVoicePeople(channelId)
  // 刚连上时服务器的「加入」事件可能还没到，先把自己放进去
  const base: VoicePerson[] = joined && !remote.some((p) => p.id === meId)
    ? [...remote, { ...info.me, micOff: false, deaf: false, live: false, joinedAt: v.since ?? Date.now() }] : remote
  const ppl = joined ? inCall(base, v, meId, bgmOn) : base
  const waiting = joined && ppl.length <= 1
  // 打出去、对方还没进来：放去电铃声（最多 30 秒，有人进来或挂断就停）
  const dialing = waiting && v.status === 'connected'
  useEffect(() => {
    if (!dialing || !getSettings().voiceSounds) return
    return loop('ringtone_outgoing', 900, 30_000)
  }, [dialing])
  const start = ppl.length ? Math.min(...ppl.map((p) => p.joinedAt)) : now
  const streamers = joined ? ppl.filter((p) => v.streams.includes(p.id)).map((p) => p.id) : []
  const cams = joined ? ppl.filter((p) => p.cam) : []
  const visual = joined ? ppl.filter((p) => p.live || p.cam).map((p) => p.id) : []
  const [focus, setFocus] = useState<string | null>(null)
  useEffect(() => { if (focus && !visual.includes(focus)) setFocus(streamers[0] ?? null) }, [visual.join(), focus])
  useEffect(() => { if (!focus && streamers.length) setFocus(streamers.find((id) => id !== meId) ?? streamers[0]) }, [streamers.join()])
  // 资料卡上点了「观看直播」：那个人出现了就放大他
  useWatchRequest(visual, setFocus)
  const fp = ppl.find((p) => p.id === focus)
  const show = joined || ppl.length > 0
  const phone = usePhone()
  const status = v.status === 'connecting' && joined ? '连接中…' : waiting ? (info.group ? '等别人加入…' : '正在呼叫…') : `${ppl.length} 人 · ${clock(now - start)}`

  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div key="call" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className={cx('shrink-0 overflow-hidden', phone ? 'px-2 pt-2' : 'px-4')}>
          <div className="lcd relative mb-2 overflow-hidden rounded-[22px] px-4 pt-4 pb-3" aria-label="通话">
            <div className="dots-rose pointer-events-none absolute inset-0 opacity-10" />
            {fp && (
              <div className="relative mb-3 h-[min(46vh,360px)]">
                <Tile p={fp} me={fp.id === meId} speaking={v.speaking.includes(fp.id)} live={fp.live} focused
                  onClick={() => setFocus(fp.live ? (streamers[(streamers.indexOf(fp.id) + 1) % streamers.length] ?? null) : null)} />
              </div>
            )}
            {!fp && cams.length > 0 && (
              <div className="relative mb-3 flex h-[min(32vh,240px)] justify-center gap-3" aria-label="摄像头">
                {cams.map((p) => (
                  <div key={p.id} className="relative aspect-[4/3] h-full max-w-full">
                    <Tile p={p} me={p.id === meId} speaking={v.speaking.includes(p.id)} onClick={() => setFocus(p.id)} />
                  </div>
                ))}
              </div>
            )}
            <div className="relative flex flex-wrap items-start justify-center gap-5">
              {ppl.map((p) => (
                <PersonMenu key={p.id} id={p.id} name={p.name} disabled={p.id === meId || !joined}>
                  <button onClick={visual.includes(p.id) ? () => setFocus(p.id) : undefined} className="flex w-[72px] flex-col items-center gap-1.5">
                    <span className="relative">
                      <Avatar id={p.id} name={p.name} src={p.avatar} size={fp ? 40 : 56} speaking={joined && v.speaking.includes(p.id)} />
                      {/* 头像右下角的小圆标：闭麦 / 关声音在最右（压在上面），背景音乐的音符叠在它左边、露出 14；
                          只有音符时它自己待在右下角。20 的圆里放 12 的图标，差 8 居中不偏；上面那个带一圈细边，深色里也分得开 */}
                      {(p.micOff || p.deaf || p.music) && (
                        <span className={cx('absolute -bottom-1 flex flex-row-reverse', p.music && (p.micOff || p.deaf) ? '-right-2' : '-right-1')}>
                          {(p.micOff || p.deaf) && (
                            <span className={cx('relative z-10 grid size-5 place-items-center rounded-full bg-surface text-rose shadow-sm', p.music && 'ring-1 ring-line')}>
                              {p.deaf ? <HeadphoneOff size={12} /> : <MicOff size={12} />}
                            </span>
                          )}
                          {p.music && (
                            <span title={s.musicMutes[p.id] && p.id !== meId ? '在放背景音乐（你没在听）' : '正在放背景音乐'}
                              className={cx('grid size-5 place-items-center rounded-full bg-surface shadow-sm', (p.micOff || p.deaf) && '-mr-1.5')}>
                              <MusicMark size={12} off={!!s.musicMutes[p.id] && p.id !== meId} />
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    <span className="flex max-w-full items-center gap-1 text-[12px] font-semibold"><span className="truncate">{p.name}</span>{p.live && <Live />}</span>
                  </button>
                </PersonMenu>
              ))}
              {waiting && info.others.slice(0, info.group ? 3 : 1).map((o) => (
                <div key={o.id} className="flex w-[72px] flex-col items-center gap-1.5 opacity-60">
                  <motion.span animate={{ scale: [1, 1.06, 1] }} transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}>
                    <Avatar id={o.id} name={o.name} src={o.avatar} size={fp ? 40 : 56} />
                  </motion.span>
                  <span className="max-w-full truncate text-[12px] font-semibold">{o.name}</span>
                </div>
              ))}
            </div>

            {/* 手机：状态单独一行，下面四个大按钮（手机不共享自己的屏幕） */}
            {phone && <div className="relative mt-3 text-center font-mono text-[11.5px] text-faint tabular-nums">{status}</div>}
            {phone && joined ? (
              <div className="relative mt-2 flex items-center justify-center gap-2">
                <Key tip={false} label={v.muted || v.deafened ? '取消静音' : '静音'} on={v.muted || v.deafened} led={v.muted || v.deafened} onClick={toggleMute} size={44}>{v.muted || v.deafened ? <MicOff size={20} /> : <Mic size={20} />}</Key>
                <Key tip={false} label={v.deafened ? '开启声音' : '关闭声音'} on={v.deafened} led={v.deafened} onClick={toggleDeafen} size={44}>{v.deafened ? <HeadphoneOff size={20} /> : <Headphones size={20} />}</Key>
                <CamKey size={44} icon={20} />
                <motion.button whileTap={{ scale: 0.95 }} transition={spring} onClick={leaveVoice}
                  className="ml-1 flex h-11 items-center gap-1.5 rounded-[13px] bg-rose px-4 text-[14px] font-semibold whitespace-nowrap text-white">
                  <PhoneOff size={18} />挂断
                </motion.button>
              </div>
            ) : (
            <div className={cx('relative flex items-center justify-center gap-2', phone ? 'mt-2' : 'mt-3')}>
              {!phone && <span className="mr-2 font-mono text-[11.5px] text-faint tabular-nums">{status}</span>}
              {joined ? (
                <>
                  <Key label={v.muted || v.deafened ? '取消静音' : '静音'} on={v.muted || v.deafened} led={v.muted || v.deafened} onClick={toggleMute} size={36}>{v.muted || v.deafened ? <MicOff size={16} /> : <Mic size={16} />}</Key>
                  <Key label={v.deafened ? '开启声音' : '关闭声音'} on={v.deafened} led={v.deafened} onClick={toggleDeafen} size={36}>{v.deafened ? <HeadphoneOff size={16} /> : <Headphones size={16} />}</Key>
                  <CamKey size={36} icon={16} />
                  <Key label={!v.canVideo && !v.sharing ? '这里不能共享屏幕' : v.sharing ? '停止共享' : '共享屏幕'} detail={v.sharing && v.shareSoftware ? SOFT_LONG : undefined} on={v.sharing} led={v.sharing && !v.shareSoftware} onClick={toggleShare} size={36} disabled={!v.canVideo && !v.sharing} className="disabled:opacity-40">{v.sharing ? <MonitorX size={16} /> : <MonitorUp size={16} />}{v.sharing && v.shareSoftware && <SoftBadge />}</Key>
                  <motion.button whileTap={{ scale: 0.95 }} transition={spring} onClick={leaveVoice}
                    className="ml-1 flex h-9 items-center gap-1.5 rounded-[11px] bg-rose px-3.5 text-[13px] font-semibold text-white hover:brightness-105">
                    <PhoneOff size={15} />挂断
                  </motion.button>
                </>
              ) : (
                <motion.button whileTap={{ scale: 0.95 }} transition={spring} onClick={() => joinVoice(c, channelId)} disabled={v.status === 'connecting'}
                  className={cx('flex items-center gap-1.5 bg-mint font-semibold text-white hover:brightness-105 disabled:opacity-60', phone ? 'h-11 rounded-[13px] px-5 text-[14px]' : 'h-9 rounded-[11px] px-4 text-[13px]')}>
                  <Phone size={phone ? 18 : 15} />加入通话
                </motion.button>
              )}
            </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
