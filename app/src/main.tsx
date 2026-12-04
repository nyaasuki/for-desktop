import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { installSystemAudio } from './lib/voice/sysaudio'

// 共享屏幕时用原生方式抓系统声音（只在桌面版生效）
installSystemAudio()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
