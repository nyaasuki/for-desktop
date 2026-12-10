import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { Roll, Tip, cx } from '../ui'
import { usingRelay } from '../lib/relay'
import { useVoiceViaRelay } from '../lib/voice/voice'

/*
  右上角的延迟：到服务器的 WebSocket 心跳来回时间。心跳 15 秒一次（lib/client.tsx 里 heartbeatInterval），
  数字跟着翻滚。< 150 ms 绿点，< 400 ms 黄点，再慢或断开是红点；走国内中转时是蓝点。
*/
export function Ping() {
  const { client, reconnecting } = useClient()
  const ms = useSnapshot(() => client?.events.ping() ?? -1, [client])
  const voiceRelay = useVoiceViaRelay()
  const ok = !reconnecting && ms >= 0
  // 走国内中转（接口或语音，lib/relay.ts）时点是蓝的：界面上只有这一个标志。
  // 提示里的「经国内中转」只在接口走中转时写：只有语音走中转时，数字量的还是直连
  const apiRelay = usingRelay()
  const dot = !ok ? 'bg-rose' : apiRelay || voiceRelay ? 'bg-blue' : ms < 150 ? 'bg-mint' : ms < 400 ? 'bg-warn' : 'bg-rose'
  return (
    <Tip side="bottom" label={ok ? (apiRelay ? '经国内中转到服务器的延迟，15 秒测一次' : '到服务器的延迟，15 秒测一次') : '没连上服务器'}>
      <div onDoubleClick={(e) => e.stopPropagation()} aria-label={ok ? `延迟 ${ms} 毫秒` : '延迟未知'}
        className="lcd mr-1 flex h-7 items-center gap-2 rounded-lg px-2.5 font-mono text-[11px] text-rose-deep">
        <span className={cx('size-1.5 rounded-full transition-colors', dot)} />
        {ok ? <><Roll value={ms} />ms</> : <span>— ms</span>}
      </div>
    </Tip>
  )
}
