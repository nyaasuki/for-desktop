import { useClient } from '../lib/client'
import { useSnapshot } from '../lib/solid'
import { Roll, Tip, cx } from '../ui'

/*
  右上角的延迟：到服务器的 WebSocket 心跳来回时间。心跳 15 秒一次（lib/client.tsx 里 heartbeatInterval），
  数字跟着翻滚。< 150 ms 绿点，< 400 ms 黄点，再慢或断开是红点。
*/
export function Ping() {
  const { client, reconnecting } = useClient()
  const ms = useSnapshot(() => client?.events.ping() ?? -1, [client])
  const ok = !reconnecting && ms >= 0
  const dot = !ok ? 'bg-rose' : ms < 150 ? 'bg-mint' : ms < 400 ? 'bg-warn' : 'bg-rose'
  return (
    <Tip side="bottom" label={ok ? '到服务器的延迟，15 秒测一次' : '没连上服务器'}>
      <div onDoubleClick={(e) => e.stopPropagation()} aria-label={ok ? `延迟 ${ms} 毫秒` : '延迟未知'}
        className="lcd mr-1 flex h-7 items-center gap-2 rounded-lg px-2.5 font-mono text-[11px] text-rose-deep">
        <span className={cx('size-1.5 rounded-full transition-colors', dot)} />
        {/* 数字和「ms」放在同一行里按基线对齐；分成两个 flex 项各自居中会差 1 像素多 */}
        {ok ? <span><Roll value={ms} /><span className="ml-2">ms</span></span> : <span>— ms</span>}
      </div>
    </Tip>
  )
}
