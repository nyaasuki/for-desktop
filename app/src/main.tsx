import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const root = document.getElementById('root')!
// 游戏内语音覆盖层是同一份页面开在第二个窗口里（标签 overlay），只渲染覆盖层，不登录、不连服务器
const label = (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label
if (label === 'sharebar' || (import.meta.env.DEV && location.hash === '#sharebar')) {
  // 共享屏幕时顶部的小条，也是同一份页面开在另一个窗口里
  import('./screens/sharebar/ShareBarWindow').then(({ mountShareBar }) => mountShareBar(root))
} else if (label === 'overlay' || (import.meta.env.DEV && location.hash === '#overlay')) {
  import('./screens/overlay/OverlayWindow').then(({ mountOverlay }) => mountOverlay(root))
} else if (label === 'toast' || (import.meta.env.DEV && location.hash === '#toast')) {
  // 自绘通知窗口（标签 toast）：同一份页面，只渲染通知卡片
  import('./screens/toast/ToastWindow').then(({ mountToast }) => mountToast(root))
} else {
  Promise.all([import('./App'), import('./lib/voice/sysaudio'), import('./lib/desktop'), import('./lib/update'), import('./lib/pwa'), import('./lib/dlgSnap')]).then(([{ App }, { installSystemAudio }, { bindDesktop }, { bindUpdates }, { registerServiceWorker }, { startDialogSnap }]) => {
    // 网页端：装成 App 用的 Service Worker（断网时的提示页）
    registerServiceWorker()
    // 共享屏幕时用原生方式抓系统声音（只在桌面版生效）
    installSystemAudio()
    // 托盘、关窗口、开机自启
    bindDesktop()
    // 自动升级的状态
    bindUpdates()
    // 居中弹窗对齐到整设备像素（窗口高度是奇数时不发虚）
    startDialogSnap()
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
}
