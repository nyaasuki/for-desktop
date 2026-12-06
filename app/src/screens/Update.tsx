import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { ArrowDownToLine, RefreshCw, Sparkles } from 'lucide-react'
import { Block, Row, Seg, Switch, btn } from '../components/form'
import { Markdown, relative } from '../lib/markdown'
import { sizeText, takeUpdateNews, updates, useUpdate, useUpdatesOff, type UpdateChannel, type UpdateNews, type UpdateState } from '../lib/update'
import { getVoice } from '../lib/voice/voice'
import { Confirm, backdrop, popup } from './server/dialogs'
import { Tip, cx } from '../ui'
import { errorText } from '../lib/client'

/*
  自动升级的界面：标题栏的「重启更新」、设置 → 关于里的「更新」一节、在语音里重启前的确认、
  换上新版本后第一次打开的「更新了什么」。
*/

/* ---------- 重启更新（标题栏和关于页共用） ---------- */

let ask: (() => void) | null = null
/** 在语音里就先确认，否则直接重启更新 */
export function askApply() { ask?.() }

/** 挂在 Shell 里：重启前的确认、出错提示、更新后的说明 */
export function UpdateHost() {
  const [confirm, setConfirm] = useState(false)
  const [err, setErr] = useState('')
  const [news, setNews] = useState<UpdateNews | null>(null)
  useEffect(() => { setNews(takeUpdateNews()) }, [])
  useEffect(() => {
    ask = () => {
      if (getVoice().status !== 'idle') { setConfirm(true); return }
      updates.apply().catch((e) => setErr(errorText(e)))
    }
    return () => { ask = null }
  }, [])
  return (
    <>
      <Confirm open={confirm} setOpen={setConfirm} title="重启更新？" action="重启更新" danger={false}
        desc="你还在语音里。重启更新会先离开语音，装好新版本后自动打开。" onConfirm={() => updates.apply()} />
      <Confirm open={!!err} setOpen={(v) => { if (!v) setErr('') }} title="没能开始更新" action="知道了" danger={false}
        desc={err} onConfirm={async () => {}} />
      <Dialog.Root open={!!news} onOpenChange={(v) => { if (!v) setNews(null) }}>
        <Dialog.Portal>
          <Dialog.Backdrop className={backdrop} />
          <Dialog.Popup className={cx(popup, 'flex max-h-[min(560px,80vh)] w-[480px] flex-col')}>
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-[13px] bg-rose-pale text-rose"><Sparkles size={20} /></span>
              <div>
                <Dialog.Title className="text-[17px] font-bold">已经更新到 v{news?.version}</Dialog.Title>
                <div className="text-[12.5px] text-faint">从 v{news?.from} 升上来的。这次更新了这些：</div>
              </div>
            </div>
            <div className="well mt-4 min-h-0 flex-1 overflow-y-auto rounded-[16px] px-4 py-3 text-[13.5px]">
              {news?.notes.trim() ? <Markdown text={news.notes} /> : <span className="text-faint">这次没有写更新说明。</span>}
            </div>
            <div className="mt-4 flex justify-end">
              <Dialog.Close className="h-9 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105">好的</Dialog.Close>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

/** 标题栏：下好了显示「重启更新」 */
export function UpdateChip() {
  const u = useUpdate()
  const show = u?.phase === 'ready' && u.canApply && u.offer
  return (
    <AnimatePresence>
      {show && (
        <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}>
          <Tip side="bottom" label={`v${u.offer!.version} 已经下好，重启就能用上`}>
            <button onClick={askApply} onDoubleClick={(e) => e.stopPropagation()}
              className="flex h-8 items-center gap-1.5 rounded-[10px] bg-rose-pale px-2.5 text-[12px] font-semibold text-rose hover:brightness-[0.98]">
              <RefreshCw size={13} />有新版本 · 重启更新
            </button>
          </Tip>
        </motion.span>
      )}
    </AnimatePresence>
  )
}

/* ---------- 设置 → 关于 ---------- */

function status(u: UpdateState) {
  if (u.checking) return '正在检查…'
  const o = u.offer
  switch (u.phase) {
    case 'ready': return `v${o?.version} 已经下好`
    case 'downloading': return `正在下载 v${o?.version}`
    case 'available': return `有新版本 v${o?.version}`
    case 'up-to-date': return '已经是最新版'
    // 检查过但没连上：下面的小字写了原因，这里不再说「还没检查过」
    default: return u.checkError ? '没能检查更新' : u.checkedAt ? '' : '还没检查过'
  }
}

export function UpdateBlock() {
  const u = useUpdate()
  const off = useUpdatesOff()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true); setErr('')
    try { await f() } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  if (!u) {
    return <Block title="更新"><Row title="自动更新" desc={off ?? '只在桌面版里有；浏览器里不检查更新。'} /></Block>
  }
  const o = u.offer
  const pct = u.total ? Math.min(100, (u.received / u.total) * 100) : 0
  const checked = u.checkedAt ? `上次检查：${relative(new Date(u.checkedAt))}` : ''
  return (
    <Block title="更新">
      <Row title={status(u) || '更新'} desc={<>
        {u.phase === 'downloading' ? `${sizeText(u.received)} / ${sizeText(u.total)}` : checked}
        {u.checkError && !u.checking && <span className="block text-rose-deep">没连上更新服务器：{u.checkError}</span>}
        {u.downloadError && <span className="block text-rose-deep">{u.downloadError}</span>}
        {err && <span className="block text-rose-deep">{err}</span>}
      </>}>
        {u.phase === 'ready' && u.canApply
          ? <button className="h-9 shrink-0 rounded-[11px] bg-rose px-3.5 text-[13px] font-bold text-white hover:brightness-105" onClick={askApply}>重启更新</button>
          : u.phase === 'available' && (!u.auto || u.downloadError)
            ? <button className={btn} disabled={busy} onClick={() => act(updates.download)}><ArrowDownToLine size={14} className="mr-1 inline" />下载{o ? `（${sizeText(o.size)}）` : ''}</button>
            : <button className={btn} disabled={busy || u.checking || u.phase === 'downloading'} onClick={() => act(updates.check)}>
                <RefreshCw size={14} className={cx('mr-1 inline', u.checking && 'animate-spin')} />检查更新
              </button>}
      </Row>
      {u.phase === 'downloading' && (
        <div className="px-1 pb-2"><div className="well h-2 overflow-hidden rounded-full"><div className="h-full rounded-full bg-rose transition-[width] duration-300" style={{ width: pct + '%' }} /></div></div>
      )}
      {o && u.phase !== 'up-to-date' && (
        <div className="well mx-1 mb-3 max-h-56 overflow-y-auto rounded-[14px] px-4 py-3 text-[13px]">
          <div className="mb-1 text-[12px] font-semibold text-faint">v{o.version} · {o.date}</div>
          {o.notes.trim() ? <Markdown text={o.notes} /> : <span className="text-faint">没有写更新说明。</span>}
        </div>
      )}
      {!u.canApply && (
        <Row title="这个副本不能自动更新" desc="开发版和旧的 MSI 安装版只能看有没有新版本。用新的安装程序装一次（会自动替换旧版本，聊天记录和设置都保留），以后就能自动更新了。" />
      )}
      <Row title="自动下载新版本" desc="在后台下好，下次重启时换上。关掉的话只提示有新版本。">
        <Switch label="自动下载新版本" on={u.auto} set={(v) => act(() => updates.setAuto(v))} />
      </Row>
      <Row title="更新渠道" desc="测试版能更早用到新功能，也可能不太稳定。">
        <Seg<UpdateChannel> id="update-channel" value={u.channel} set={(v) => act(() => updates.setChannel(v))} options={[{ v: 'stable', label: '正式版' }, { v: 'dev', label: '测试版' }]} />
      </Row>
    </Block>
  )
}
