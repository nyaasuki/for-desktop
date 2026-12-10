/*
  直播（屏幕共享画面和直播声音）的接收缓冲。

  浏览器默认的自适应缓冲只求低延迟：刚开始看只有几十毫秒，慢慢才涨到一两百毫秒。
  直播画面的关键帧很大（别的观众一丢包就会要，大约几秒一个），晚到两三百毫秒画面就顿一下；
  主播上传偶尔卡 1 秒左右也一样。2026-12-11 实测（观众端 getStats）：
    默认缓冲 3 分钟冻 10 次、几乎都在关键帧那一秒；500 ms 时 35 个关键帧一次没冻；
    1 秒能接住「某一秒只到几帧」的断档，600 / 700 ms 接不住。
  所以订阅到直播的两路时就把缓冲目标定成 1 秒（看到一半再改会顿一下，要一订阅就设），
  代价是直播比实时晚 1 秒左右。语音、摄像头、背景音乐都不动，还是浏览器默认的低延迟。

  LiveKit 会复用收流的通道（transceiver），所以每次订阅都重新设一遍：直播两路设 1 秒，
  别的轨道明确设回默认（null），免得一个用过直播的通道换给语音后还留着 1 秒缓冲。
  正确性只靠订阅时这一下；退订时 LiveKit 多半已经把 track.receiver 置空，那里清不清都行。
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
    // 不能「读出来一样就跳过」：LiveKit 撤轨道时用 playoutDelayHint = undefined 清掉底层缓冲，
    // 但 jitterBufferTarget 读出来还是旧值；服务器又会复用同一个收流通道，跳过就悄悄回到几十毫秒
    if ('jitterBufferTarget' in r) { r.jitterBufferTarget = ms; return }
    // 老 Chrome 的非标准写法：秒
    const old = r as { playoutDelayHint?: number | null }
    if ('playoutDelayHint' in old) old.playoutDelayHint = ms === null ? null : ms / 1000
  } catch (e) {
    console.warn('[voice] 设置接收缓冲失败', e)
  }
}
