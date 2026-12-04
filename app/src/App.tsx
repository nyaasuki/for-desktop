import { AnimatePresence, motion } from 'motion/react'
import { Tooltip } from '@base-ui/react/tooltip'
import { ClientProvider, useClient } from './lib/client'
import { Login, DotLogo } from './screens/Login'
import { Shell } from './screens/Shell'
import { TitleBar } from './components/TitleBar'

function Connecting() {
  const { instance } = useClient()
  return (
    <div className="flex h-full flex-col bg-body">
      <TitleBar />
      <div className="grid flex-1 place-items-center">
        <div className="flex flex-col items-center gap-6">
          <DotLogo dot={6} />
          <div className="font-mono text-[12px] tracking-wider text-faint">正在连接 {instance.replace(/^https?:\/\//, '')}…</div>
        </div>
      </div>
    </div>
  )
}

function Screens() {
  const { phase } = useClient()
  const key = phase === 'ready' ? 'app' : phase === 'login' || phase === 'onboard' ? 'login' : 'connecting'
  return (
    <AnimatePresence mode="wait">
      <motion.div key={key} className="h-full" initial={{ opacity: 0, filter: 'blur(6px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
        {key === 'app' ? <Shell /> : key === 'login' ? <Login /> : <Connecting />}
      </motion.div>
    </AnimatePresence>
  )
}

export function App() {
  return (
    <Tooltip.Provider delay={300}>
      <ClientProvider>
        <Screens />
      </ClientProvider>
    </Tooltip.Provider>
  )
}
