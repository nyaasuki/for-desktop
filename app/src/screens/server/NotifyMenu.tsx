import { useState, type ReactNode } from 'react'
import { ContextMenu } from '@base-ui/react/context-menu'
import { Bell, BellOff, Check, CheckCheck, ChevronRight, Copy, Flag, FolderInput, FolderMinus, FolderPlus } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { annDefault, channelOwnLevel, muteUntil, serverFlag, serverLevel, setLevel, setMute, setServerFlag, untilText, channelMutedOnly, serverMuted, type Level, type ServerFlag } from '../../lib/notifyPrefs'
import { copyText } from './dialogs'
import { openReport } from '../Report'
import { LongPressSheet, SheetLabel, SheetRow } from '../../components/Sheet'
import { cx } from '../../ui'
import { usePhone } from '../../lib/layout'
import { createFolder, entries, folderOf, folders, move, placeInFolder, setOrder } from '../../lib/ordering'

/*
  右键菜单里的「静音」和「通知设置」两个子菜单，频道、服务器、私信共用。
  静音：15 分钟 / 1 小时 / 8 小时 / 24 小时 / 直到我取消；静音中就显示「取消静音」和到什么时候。
  通知：全部消息 / 只有 @ 我 / 不通知；频道多一个「跟服务器」。
*/

export const menuPopup = 'raised w-52 origin-[var(--transform-origin)] rounded-[16px] p-1.5 outline-none transition-[scale,opacity] duration-150 data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0'
export const menuItem = 'flex h-9 cursor-default items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] outline-none select-none data-highlighted:bg-rose-soft data-highlighted:text-rose-deep data-popup-open:bg-rose-soft data-popup-open:text-rose-deep'

const DURATIONS: [string, number | undefined][] = [['15 分钟', 15], ['1 小时', 60], ['8 小时', 480], ['24 小时', 1440], ['直到我取消', undefined]]
const LEVEL_NAME: Record<Level, string> = { all: '全部消息', mention: '只有 @ 我', none: '不通知' }

function Sub({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <ContextMenu.SubmenuRoot>
      <ContextMenu.SubmenuTrigger className={menuItem}>{icon}<span className="flex-1">{label}</span><ChevronRight size={14} className="text-faint" /></ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal className="relative z-50">
        <ContextMenu.Positioner className="z-50 outline-none" sideOffset={6} alignOffset={-6}>
          <ContextMenu.Popup className={menuPopup}>{children}</ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>
  )
}

/** kind=channel 时 serverId 是它所在的服务器（私信、群没有） */
export function NotifyItems({ kind, id, serverId, what, ann = false }: { kind: 'server' | 'channel'; id: string; serverId?: string; what: string; ann?: boolean }) {
  const st = useSnapshot(() => ({
    muted: kind === 'server' ? serverMuted(id) : channelMutedOnly(id),
    until: muteUntil(kind, id),
    byServer: kind === 'channel' && !!serverId && serverMuted(serverId),
    level: (kind === 'server' ? serverLevel(id) : channelOwnLevel(id) ?? 'default') as Level | 'default',
    parent: serverId ? annDefault(ann, serverLevel(serverId)) : undefined,
    flags: { everyone: serverFlag(id, 'everyone'), roles: serverFlag(id, 'roles'), hideMuted: serverFlag(id, 'hideMuted') } as Record<ServerFlag, boolean>,
  }), [kind, id, serverId, ann])
  const levels: (Level | 'default')[] = kind === 'channel' && serverId ? ['default', 'all', 'mention', 'none'] : ['all', 'mention', 'none']
  return (
    <>
      {st.muted ? (
        <ContextMenu.Item onClick={() => setMute(kind, id, false)} className={menuItem}>
          <Bell size={15} /><span className="flex min-w-0 flex-1 flex-col leading-tight">取消静音<span className="truncate font-mono text-[10.5px] text-faint">{untilText(st.until)}</span></span>
        </ContextMenu.Item>
      ) : st.byServer ? (
        <div className="flex h-9 items-center gap-2.5 px-2.5 text-[13px] text-faint"><BellOff size={15} />服务器已静音</div>
      ) : (
        <Sub label={`静音${what}`} icon={<BellOff size={15} />}>
          {DURATIONS.map(([label, min]) => <ContextMenu.Item key={label} onClick={() => setMute(kind, id, true, min)} className={menuItem}>{label}</ContextMenu.Item>)}
        </Sub>
      )}
      <Sub label="通知设置" icon={<Bell size={15} />}>
        <ContextMenu.RadioGroup value={st.level} onValueChange={(v: Level | 'default') => setLevel(kind, id, v === 'default' ? undefined : v)}>
          {levels.map((l) => (
            <ContextMenu.RadioItem key={l} value={l} closeOnClick className={menuItem}>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                {l === 'default' ? (ann ? '公告默认' : '跟服务器') : LEVEL_NAME[l]}
                {l === 'default' && st.parent && <span className="font-mono text-[10.5px] text-faint">现在是{LEVEL_NAME[st.parent]}</span>}
              </span>
              <ContextMenu.RadioItemIndicator><Check size={14} /></ContextMenu.RadioItemIndicator>
            </ContextMenu.RadioItem>
          ))}
        </ContextMenu.RadioGroup>
        {kind === 'server' && <>
          <div className="my-1 h-px bg-line" />
          {([['everyone', '屏蔽 @所有人 和 @在线'], ['roles', '屏蔽身份组提及'], ['hideMuted', '隐藏静音的频道']] as [ServerFlag, string][]).map(([k, label]) => (
            <ContextMenu.CheckboxItem key={k} checked={st.flags[k]} onCheckedChange={(v) => setServerFlag(id, k, v)} className={menuItem}>
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <ContextMenu.CheckboxItemIndicator><Check size={14} /></ContextMenu.CheckboxItemIndicator>
            </ContextMenu.CheckboxItem>
          ))}
        </>}
      </Sub>
    </>
  )
}

/** 手机长按面板里的静音和通知：静音点开一排时长，通知是一排分段按钮 */
export function NotifySheetRows({ kind, id, serverId, what, ann = false }: { kind: 'server' | 'channel'; id: string; serverId?: string; what: string; ann?: boolean }) {
  const st = useSnapshot(() => ({
    muted: kind === 'server' ? serverMuted(id) : channelMutedOnly(id),
    until: muteUntil(kind, id),
    byServer: kind === 'channel' && !!serverId && serverMuted(serverId),
    level: (kind === 'server' ? serverLevel(id) : channelOwnLevel(id) ?? 'default') as Level | 'default',
  }), [kind, id, serverId])
  const [muting, setMuting] = useState(false)
  const levels: (Level | 'default')[] = kind === 'channel' && serverId ? ['default', 'all', 'mention', 'none'] : ['all', 'mention', 'none']
  const short: Record<Level | 'default', string> = { default: ann ? '默认' : '跟服务器', all: '全部', mention: '@ 我', none: '不通知' }
  return (
    <>
      {st.muted ? (
        <SheetRow icon={<Bell size={20} />} onClick={() => setMute(kind, id, false)} right={<span className="shrink-0 font-mono text-[12px] text-faint">{untilText(st.until)}</span>}>取消静音</SheetRow>
      ) : st.byServer ? (
        <div className="flex h-12 items-center gap-3.5 px-5 text-[15px] text-faint"><span className="grid size-6 place-items-center"><BellOff size={20} /></span>服务器已静音</div>
      ) : (
        <>
          <SheetRow icon={<BellOff size={20} />} onClick={() => setMuting((x) => !x)} right={<ChevronRight size={18} className={cx('shrink-0 text-faint transition-transform', muting && 'rotate-90')} />}>静音{what}</SheetRow>
          {muting && (
            <div className="flex flex-wrap gap-2 px-5 pb-2">
              {DURATIONS.map(([label, min]) => (
                <button key={label} onClick={() => { setMute(kind, id, true, min); setMuting(false) }} className="well h-10 rounded-[12px] px-3.5 text-[14px] text-ink">{label}</button>
              ))}
            </div>
          )}
        </>
      )}
      <SheetLabel>通知</SheetLabel>
      <div role="radiogroup" aria-label="通知设置" className="well mx-4 mb-1 flex gap-0.5 rounded-[13px] p-[3px]">
        {levels.map((l) => (
          <button key={l} role="radio" aria-checked={st.level === l} onClick={() => setLevel(kind, id, l === 'default' ? undefined : l)}
            className={cx('h-10 min-w-0 flex-1 truncate rounded-[10px] px-1 text-[13.5px] font-semibold transition-colors', st.level === l ? 'bg-paper text-rose-deep shadow-[0_1px_3px_rgb(60_50_40/.2)]' : 'text-faint')}>{short[l]}</button>
        ))}
      </div>
    </>
  )
}

/** 服务器栏图标的右键菜单 */
export function ServerRailMenu({ serverId, children }: { serverId: string; children: ReactNode }) {
  const { client } = useClient()
  const c = client!
  const name = useSnapshot(() => c.servers.get(serverId)?.name ?? '', [serverId])
  const known = () => c.servers.toList().map((s) => s.id)
  const own = useSnapshot(() => c.servers.get(serverId)?.ownerId === c.user?.id, [serverId])
  // 缩减版的长按面板只在手机布局用；触屏的电脑布局（iPad 横屏、Windows 平板）照旧用完整的右键菜单（长按也能打开）
  const touch = usePhone()
  // 文件夹列表；mine 是它现在在的文件夹，after 是移出来后放在那个文件夹后面
  const box = useSnapshot(() => {
    const ids = known()
    const top = entries(ids).map((e) => e.id)
    const mine = folderOf(serverId)?.id
    return { list: folders().map((f) => ({ id: f.id, name: f.name, colour: f.colour })), top, mine, after: mine ? top[top.indexOf(mine) + 1] : undefined }
  }, [serverId])
  const newFolder = () => {
    const at = box.mine ? box.top.indexOf(box.mine) + 1 : box.top.indexOf(serverId)
    const fid = createFolder('新文件夹', [serverId])
    const top = box.top.filter((id) => id !== serverId)
    top.splice(at === -1 ? top.length : Math.min(at, top.length), 0, fid)
    setOrder(top)
  }
  if (touch) return (
    <LongPressSheet label={name || '服务器'} rows={(close) => <>
      <SheetRow icon={<CheckCheck size={20} />} onClick={() => { c.servers.get(serverId)?.ack().catch(() => {}); close() }}>全部标为已读</SheetRow>
      <NotifySheetRows kind="server" id={serverId} what="服务器" />
      <div className="mx-5 my-1 h-px bg-line" />
      <SheetRow icon={<Copy size={20} />} onClick={() => { copyText(serverId); close() }}>复制服务器 ID</SheetRow>
      {!own && <SheetRow icon={<Flag size={20} />} onClick={() => { close(); openReport({ type: 'Server', id: serverId }) }}>举报服务器</SheetRow>}
    </>}>{children}</LongPressSheet>
  )
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger render={<div />}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal className="relative z-50">
        <ContextMenu.Positioner className="z-50 outline-none">
          <ContextMenu.Popup className={menuPopup}>
            <div className="truncate px-2.5 pt-1 pb-1.5 font-mono text-[11px] text-faint">{name}</div>
            <ContextMenu.Item onClick={() => { c.servers.get(serverId)?.ack().catch(() => {}) }} className={menuItem}><CheckCheck size={15} />全部标为已读</ContextMenu.Item>
            <div className="my-1 h-px bg-line" />
            <NotifyItems kind="server" id={serverId} what="服务器" />
            <div className="my-1 h-px bg-line" />
            <Sub label="放进文件夹" icon={<FolderInput size={15} />}>
              {box.list.filter((f) => f.id !== box.mine).map((f) => (
                <ContextMenu.Item key={f.id} onClick={() => { placeInFolder(f.id, serverId); setOrder(box.top.filter((id) => id !== serverId)) }} className={menuItem}>
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: f.colour ?? '#8a847e' }} /><span className="min-w-0 flex-1 truncate">{f.name || '文件夹'}</span>
                </ContextMenu.Item>
              ))}
              <ContextMenu.Item onClick={newFolder} className={menuItem}><FolderPlus size={15} />新文件夹</ContextMenu.Item>
            </Sub>
            {box.mine && <ContextMenu.Item onClick={() => move(known(), serverId, box.after)} className={menuItem}><FolderMinus size={15} />移出文件夹</ContextMenu.Item>}
            <div className="my-1 h-px bg-line" />
            <ContextMenu.Item onClick={() => copyText(serverId)} className={menuItem}><Copy size={15} />复制服务器 ID</ContextMenu.Item>
            {!own && <ContextMenu.Item onClick={() => openReport({ type: 'Server', id: serverId })} className={menuItem}><Flag size={15} />举报服务器</ContextMenu.Item>}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
