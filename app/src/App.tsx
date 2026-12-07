import { useState } from 'react'
import { AnimatePresence, MotionConfig, MotionGlobalConfig, motion } from 'motion/react'
import { currentRoute, isEmailAction, replacePath } from './lib/route'
import { Tooltip } from '@base-ui/react/tooltip'
import { ClientProvider, KeepClient, useClient } from './lib/client'
import { Login, DotLogo } from './screens/Login'
import { Shell } from './screens/Shell'
import { TitleBar } from './components/TitleBar'
import { useSettings } from './lib/settings'

function Connecting() {
  const { instance, error, abandon } = useClient()
  return (
    <div className="flex h-full flex-col bg-body">
      <TitleBar />
      <div className="grid flex-1 place-items-center">
        <div className="flex flex-col items-center gap-6">
          <DotLogo dot={6} />
          <div className="font-mono text-[12px] tracking-wider text-faint">{instance ? `正在连接 ${instance.replace(/^https?:\/\//, '')}…` : '正在启动…'}</div>
          {/* 服务器连不上时（比如开机自启网络还没好）说一声，会自己重试，网络恢复或切回窗口时马上再试 */}
          {error && <div className="-mt-3 text-center text-[12px] text-faint">{error}<br />会自动重试，网络恢复后马上连上</div>}
          {error && <button onClick={() => void abandon()} className="-mt-2 rounded-[10px] px-3 py-1.5 text-[12.5px] font-semibold text-rose-deep hover:bg-rose-soft">回到登录页</button>}
        </div>
      </div>
    </div>
  )
}

function Screens() {
  const { phase } = useClient()
  // 网页端打开的是邮件里的链接（验证邮箱、重设密码、删除账号）：不管登没登录先办这件事，办完地址换回 / 再进正常界面
  const [link, setLink] = useState(() => { const r = currentRoute(); return isEmailAction(r) ? r : undefined })
  const key = link ? 'link' : phase === 'ready' ? 'app' : phase === 'login' || phase === 'onboard' ? 'login' : 'connecting'
  return (
    <AnimatePresence mode="wait">
      <motion.div key={key} className="h-full" initial={{ opacity: 0, filter: 'blur(6px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
        {key === 'link' ? <Login link={link} onLinkDone={() => { replacePath('/'); setLink(undefined) }} />
          : key === 'app' ? <KeepClient><Shell /></KeepClient> : key === 'login' ? <Login /> : <Connecting />}
      </motion.div>
    </AnimatePresence>
  )
}

export function App() {
  // 「关掉动效」时 motion 的动画一律直接跳到结束（切页的淡入、模糊也没有），CSS 过渡在 index.css 里关
  const { reduceMotion } = useSettings()
  MotionGlobalConfig.instantAnimations = reduceMotion
  return (
    <MotionConfig reducedMotion={reduceMotion ? 'always' : 'user'}>
      <Tooltip.Provider delay={300}>
        <ClientProvider>
          <Screens />
        </ClientProvider>
      </Tooltip.Provider>
    </MotionConfig>
  )
}
