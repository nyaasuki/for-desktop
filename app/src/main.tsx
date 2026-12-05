import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { installSystemAudio } from './lib/voice/sysaudio'
import { bindDesktop } from './lib/desktop'

// 共享屏幕时用原生方式抓系统声音（只在桌面版生效）
installSystemAudio()
// 托盘、关窗口、开机自启
bindDesktop()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
