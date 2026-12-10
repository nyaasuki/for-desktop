/*
  直播（屏幕共享画面和直播声音）的接收缓冲。

  浏览器默认的自适应缓冲只求低延迟：刚开始看只有几十毫秒，慢慢才涨到一两百毫秒。
  直播画面的关键帧很大（别的观众一丢包就会要，大约几秒一个），晚到两三百毫秒画面就顿一下；
  主播上传偶尔卡 1 秒左右也一样。2026-12-11 实测（观众端 getStats）：
    默认缓冲 3 分钟冻 10 次、几乎都在关键帧那一秒；500 ms 时 35 个关键帧一次没冻；
    1 秒能接住「某一秒只到几帧」的断档，600 / 700 ms 接不住。
  所以订阅到直播的两路时就把缓冲目标定成 1 秒（看到一半再改会顿一下，要一订阅就设），
  代价是直播比实时晚 1 秒左右。语音、摄像头、背景音乐都不动，还是浏览器默认的低延迟。

  LiveKit 会复用收流的通道（transceiver），所以别的轨道订阅时也明确设回默认（null），
  免得一个用过直播的通道换给语音后还留着 1 秒缓冲。
*/

/** 直播两路的缓冲目标（毫秒） */
export const STREAM_BUFFER_MS = 1000

type Receiver = RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number | null }

/** 给一个收流通道设缓冲目标；ms 为 null 表示交回浏览器自适应 */
export function setReceiverBuffer(receiver: RTCRtpReceiver | undefined, ms: number | null) {
  const r = receiver as Receiver | undefined
  if (!r) return
  try {
    // 标准写法（Chrome / Edge 114+、WebView2 同内核）：毫秒
    if ('jitterBufferTarget' in r) { if (r.jitterBufferTarget !== ms) r.jitterBufferTarget = ms; return }
    // 老 Chrome 的非标准写法：秒
    const old = r as { playoutDelayHint?: number | null }
    if ('playoutDelayHint' in old) { const s = ms === null ? null : ms / 1000; if (old.playoutDelayHint !== s) old.playoutDelayHint = s }
  } catch (e) {
    console.warn('[voice] 设置接收缓冲失败', e)
  }
}
