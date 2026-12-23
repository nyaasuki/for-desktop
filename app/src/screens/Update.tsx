import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import { AppWindow, ArrowDownToLine, RefreshCw, Sparkles } from 'lucide-react'
import { Block, Row, Seg, Switch, btn } from '../components/form'
import { Markdown, relative } from '../lib/markdown'
import { sizeText, takeUpdateNews, updates, useUpdate, useUpdatesOff, type UpdateChannel, type UpdateNews, type UpdateState } from '../lib/update'
import { getVoice } from '../lib/voice/voice'
import { Confirm, backdrop, popup } from './server/dialogs'
import { Tip, cx } from '../ui'
import { errorText } from '../lib/client'
import { isOld, remindLater, snoozed, updateWebview2, webview2Version, WEBVIEW2_MIN, WEBVIEW2_PAGE } from '../lib/webview2'
import { quitApp } from '../lib/desktop'
import { isMacApp, openExternal } from '../lib/native'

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
      <Webview2Dialog />
      <Confirm open={confirm} setOpen={setConfirm} title="重启更新？" action="重启更新"
        desc="你还在语音里。重启更新会先离开语音，装好新版本后自动打开。" onConfirm={() => updates.apply()} />
      <Confirm open={!!err} setOpen={(v) => { if (!v) setErr('') }} title="没能开始更新" action="知道了"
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

/* ---------- WebView2 太旧的提醒 ---------- */

let openWv2: (() => void) | null = null
/** 设置 → 关于里的「更新」按钮：打开同一个弹窗 */
export function askWebview2() { openWv2?.() }

type Wv2Phase = { k: 'ask' } | { k: 'busy' } | { k: 'done'; version: string | null } | { k: 'fail'; err: string }

/** 启动时看一次 WebView2 版本：低于 118（最近 7 天没点过「以后再说」）就弹出来。不拦着用，点掉照样能用 */
function Webview2Dialog() {
  const [open, setOpen] = useState(false)
  const [version, setVersion] = useState<string | null>(null)
  const [phase, setPhase] = useState<Wv2Phase>({ k: 'ask' })
  useEffect(() => {
    let alive = true
    openWv2 = () => { setPhase({ k: 'ask' }); setOpen(true) }
    webview2Version().then((v) => { if (!alive) return; setVersion(v); if (isOld(v) && !snoozed()) setOpen(true) })
    return () => { alive = false; openWv2 = null }
  }, [])
  const busy = phase.k === 'busy'
  // 更新中不让点外面关掉：微软的安装程序还在跑，关了也看不到结果
  const close = (v: boolean) => { if (!v && !busy) { if (phase.k === 'ask') remindLater(); setOpen(false) } }
  const run = async () => {
    setPhase({ k: 'busy' })
    try {
      const v = await updateWebview2()
      // 安装程序说装好了，但版本还是旧的（有的电脑 Edge 更新服务被关掉了）：当成没成，让用户自己去下载
      if (isOld(v)) setPhase({ k: 'fail', err: `安装程序跑完了，但版本还是 ${v}。可能是这台电脑关掉了 Edge 的更新服务。` })
      else setPhase({ k: 'done', version: v })
    // Rust 那边给的是写好的中文句子，原样显示
    } catch (e) { setPhase({ k: 'fail', err: typeof e === 'string' ? e : e instanceof Error ? e.message : errorText(e) }) }
  }
  const title = phase.k === 'done' ? 'WebView2 更新好了' : phase.k === 'fail' ? '没能自动更新 WebView2' : 'WebView2 版本有点旧'
  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={cx(popup, 'w-[440px]')}>
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-[13px] bg-rose-pale text-rose"><AppWindow size={20} /></span>
            <div className="min-w-0">
              {/* 两行的行高加起来正好 40，和左边的图标块一样高：图标块不会被撑出来的半个像素顶偏 */}
              <Dialog.Title className="text-[17px] leading-[22px] font-bold">{title}</Dialog.Title>
              <div className="font-mono text-[12px] leading-[18px] text-faint [overflow-wrap:anywhere]">
                {phase.k === 'done' && phase.version ? `${version ?? '?'} → ${phase.version}` : `当前版本 ${version ?? '未知'}`}
              </div>
            </div>
          </div>
          {/* 所有行高、间距都是偶数：弹窗总高是偶数，居中（上移一半）后还在整像素上，100% 缩放下字不发虚 */}
          <Dialog.Description render={<div />} className="mt-3 text-[13px] leading-[22px] text-pretty text-sub">
            {phase.k === 'done' ? <p>退出 Stoat 再打开就能用上新版本。</p>
              : phase.k === 'fail' ? <>
                  <p className="font-semibold text-rose-deep [overflow-wrap:anywhere]">{phase.err}</p>
                  <p className="mt-2">可以打开微软的下载页，下载「常青引导程序」（Evergreen Bootstrapper）自己装一下，装好后重新打开 Stoat。</p>
                </>
              : <>
                  <p>Stoat 的界面是系统里的 Microsoft Edge WebView2 渲染的。这台电脑上的版本低于 {WEBVIEW2_MIN}，缺了不少安全更新，个别界面细节也可能显示不对。</p>
                  <p className="mt-2">{busy ? '微软的安装程序正在另一个窗口里更新，装完会回到这里。' : '更新只要一两分钟，会弹出管理员授权，不用重装 Stoat。'}</p>
                </>}
          </Dialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            {phase.k === 'done' ? <>
              <Dialog.Close className={cancelBtn}>稍后</Dialog.Close>
              <button autoFocus className={primaryBtn} onClick={() => void quitApp()}>退出 Stoat</button>
            </> : phase.k === 'fail' ? <>
              <Dialog.Close className={cancelBtn}>关闭</Dialog.Close>
              <button autoFocus className={primaryBtn} onClick={() => void openExternal(WEBVIEW2_PAGE)}>打开下载页</button>
            </> : <>
              <Dialog.Close disabled={busy} className={cancelBtn}>以后再说</Dialog.Close>
              <button autoFocus disabled={busy} className={cx(primaryBtn, 'flex items-center gap-1.5')} onClick={() => void run()}>
                {busy ? <><RefreshCw size={14} className="animate-spin" />正在更新…</> : '现在更新'}
              </button>
            </>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const cancelBtn = 'h-9 shrink-0 rounded-[11px] px-4 text-[13.5px] font-semibold text-sub hover:bg-black/[0.05] disabled:opacity-50'
const primaryBtn = 'h-9 shrink-0 rounded-[11px] bg-rose px-4 text-[13.5px] font-bold text-white hover:brightness-105 disabled:opacity-70'

/** 设置 → 关于：WebView2 版本，太旧时带「更新」按钮 */
export function Webview2Row() {
  const [v, setV] = useState<string | null>(null)
  useEffect(() => { void webview2Version().then(setV) }, [])
  if (!v) return null
  const old = isOld(v)
  return (
    <Row title="WebView2" desc={old ? `低于 ${WEBVIEW2_MIN}，建议更新` : undefined}>
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <span className={cx('min-w-0 font-mono text-[12.5px] [overflow-wrap:anywhere]', old ? 'text-rose-deep' : 'text-sub')}>{v}</span>
        {old && <button className={btn} onClick={askWebview2}>更新</button>}
      </span>
    </Row>
  )
}

/** 标题栏：下好了显示「重启更新」 */
export function UpdateChip() {
  const u = useUpdate()
  const show = u?.phase === 'ready' && u.canApply && u.offer
  return (
    <AnimatePresence>
      {show && (
        <motion.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} className="shrink-0">
          <Tip side="bottom" label={`v${u.offer!.version} 已经下好，重启就能用上`}>
            <button onClick={askApply} onDoubleClick={(e) => e.stopPropagation()}
              className="flex h-8 items-center gap-1.5 rounded-[10px] bg-rose-pale px-2.5 text-[12px] font-semibold whitespace-nowrap text-rose hover:brightness-[0.98]">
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
            ? <button className={cx(btn, 'flex items-center gap-1.5')} disabled={busy} onClick={() => act(updates.download)}><ArrowDownToLine size={14} />下载{o ? `（${sizeText(o.size)}）` : ''}</button>
            : <button className={cx(btn, 'flex items-center gap-1.5')} disabled={busy || u.checking || u.phase === 'downloading'} onClick={() => act(updates.check)}>
                <RefreshCw size={14} className={cx(u.checking && 'animate-spin')} />检查更新
              </button>}
      </Row>
      {u.phase === 'downloading' && (
        <div className="py-3.5"><div className="well h-2 overflow-hidden rounded-full"><div className="h-full rounded-full bg-rose transition-[width] duration-300" style={{ width: pct + '%' }} /></div></div>
      )}
      {o && u.phase !== 'up-to-date' && (
        <div className="py-3.5">
          <div className="well max-h-56 overflow-y-auto rounded-[14px] px-4 py-3 text-[13px]">
            <div className="mb-1 text-[12px] font-semibold text-faint">v{o.version} · {o.date}</div>
            {o.notes.trim() ? <Markdown text={o.notes} /> : <span className="text-faint">没有写更新说明。</span>}
          </div>
        </div>
      )}
      {!u.canApply && (
        <Row title="这个副本不能自动更新" desc={u.cannotApply
          ? <span className="[overflow-wrap:anywhere]">{u.cannotApply}</span>
          : (isMacApp
          ? '先把 Stoat 拖进「应用程序」文件夹，再从那里打开，以后就能自动更新了。直接在下载文件夹或安装盘里打开的只能看有没有新版本。'
          : '开发版和旧的 MSI 安装版只能看有没有新版本。用新的安装程序装一次（会自动替换旧版本，聊天记录和设置都保留），以后就能自动更新了。')} />
      )}
      <Row title="自动下载新版本" desc="在后台下好，点「重启更新」就换上。关掉的话只提示有新版本。">
        <Switch label="自动下载新版本" on={u.auto} set={(v) => act(() => updates.setAuto(v))} />
      </Row>
      <Row title="更新渠道" desc="测试版能更早用到新功能，也可能不太稳定。">
        <Seg<UpdateChannel> id="update-channel" value={u.channel} set={(v) => act(() => updates.setChannel(v))} options={[{ v: 'stable', label: '正式版' }, { v: 'dev', label: '测试版' }]} />
      </Row>
    </Block>
  )
}
