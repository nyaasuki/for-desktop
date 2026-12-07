import { useState } from 'react'
import { Check, Share, SquarePlus, X } from 'lucide-react'
import { dismissInstall, isIPad, promptInstall, useInstall } from '../../lib/pwa'
import { Sheet } from '../../components/Sheet'

/*
  装到主屏幕（PWA）的入口：
  - InstallBanner：手机列表页顶上的一条，可以关（30 天不再出来）
  - useInstallAction：「我」页面、设置「关于」里的一行用；安卓 / 电脑弹浏览器的安装框，iPhone 升起三步说明
*/

export function useInstallAction() {
  const st = useInstall()
  const [ios, setIos] = useState(false)
  const run = () => { if (st.how === 'prompt') void promptInstall(); else if (st.how === 'ios') setIos(true) }
  return { can: st.can, how: st.how, banner: st.banner, run, sheet: <IosInstallSheet open={ios} onClose={() => setIos(false)} /> }
}

export function InstallBanner() {
  const a = useInstallAction()
  if (!a.banner) return a.sheet
  return (
    <>
      <div role="region" aria-label="装到主屏幕" className="raised mb-2.5 flex shrink-0 items-center gap-2.5 rounded-[18px] py-1.5 pr-1 pl-2.5">
        {/* 窄屏（360 及以下的安卓、320 的小 iPhone）列表栏只有两百多宽：去掉图标和副标题，标题不被截 */}
        <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-rose-soft text-rose-deep max-[399px]:hidden"><SquarePlus size={20} /></span>
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[14px] font-bold">装到主屏幕</span>
          <span className="block truncate text-[12px] text-faint max-[399px]:hidden">像 App 一样全屏打开</span>
        </span>
        <button onClick={a.run} className="h-10 shrink-0 rounded-[12px] bg-rose px-3.5 text-[14px] font-bold text-white active:brightness-95">安装</button>
        <button onClick={dismissInstall} aria-label="不用了" className="grid size-10 shrink-0 place-items-center rounded-full text-faint active:bg-black/[0.05]"><X size={20} /></button>
      </div>
      {a.sheet}
    </>
  )
}

/** iPhone 没有一键安装：教用户点 Safari 的「分享」→「添加到主屏幕」→「添加」 */
export function IosInstallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const steps = [
    // 新版 iOS 的 Safari 把「分享」收进了「⋯」里；iPad 的分享键在地址栏旁边
    { text: isIPad ? <>点地址栏旁边的「分享」（或「⋯」里的「分享」）</> : <>点浏览器的「分享」（新版在「⋯」里）</>, icon: <Share size={20} /> },
    { text: <>往下找到「添加到主屏幕」</>, icon: <SquarePlus size={20} /> },
    { text: <>点右上角「添加」</>, icon: <Check size={20} /> },
  ]
  return (
    <Sheet open={open} onClose={onClose} label="装到主屏幕">
      <div className="px-5 pb-1">
        <div className="text-[17px] font-bold">装到主屏幕</div>
        <p className="mt-1 text-[13px] leading-relaxed text-sub">装好以后从桌面图标打开，没有浏览器的地址栏，用起来和 App 一样。</p>
      </div>
      <ol className="space-y-2 px-4 pt-3">
        {steps.map((s, i) => (
          <li key={i} className="well flex min-h-12 items-center gap-3 rounded-[14px] px-3 py-2">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-rose font-mono text-[12px] font-bold text-white">{i + 1}</span>
            <span className="min-w-0 flex-1 text-[14.5px]">{s.text}</span>
            <span className="grid size-6 shrink-0 place-items-center text-sub">{s.icon}</span>
          </li>
        ))}
      </ol>
      <div className="px-4 pt-4"><button onClick={onClose} className="well h-12 w-full rounded-[14px] text-[15px] font-semibold">知道了</button></div>
    </Sheet>
  )
}

