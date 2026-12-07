#!/usr/bin/env node
/*
  回声消除外放自测（第 2 版）：在一个已经打开调试端口的 Chromium / WebView2 页面里跑。
  从扬声器放语音样噪声，「响一秒、停一秒」地循环，同时录麦克风，对比响的时候和停的时候的音量，
  差出来的那部分就是回声。这样回声比底噪还小也能分辨。只算音量（dBFS），不保存任何录音。

  用法（Node 22 以上，不用装依赖）：
    node aec-test.mjs [--port 9222] [--match tauri.localhost] [--cycles 9]

  Windows 客户端怎么打开调试端口（先把客户端完全退出，托盘里也退）：
    PowerShell:  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"; & "客户端 exe 路径"
  测的时候：不要在通话里；摘下耳机，用扬声器外放；测完把客户端退出再正常打开。

  测三轮，每轮约 20 秒：
    1 不消回声：按客户端的播放方式放（LiveKit webAudioMix：静音的 <audio> + AudioContext），回声消除关 → 回声本来有多大
    2 客户端的方式：同样的播放方式，回声消除开 → 朋友那边实际的效果
    3 对照：用 <audio> 元素直接放，回声消除开 → 这种方式在 Chromium 里一定会被消掉
*/
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d }
const port = arg('port', '9222'), match = arg('match', 'tauri.localhost'), cycles = +arg('cycles', '9')

async function inPage(cycles) {
  const PERIOD = 2000, SKIP = 2 // 一响一停 2 秒；算的时候边上各留 200 ms 不算；前 2 个循环留给回声消除适应
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const made = { ctx: [], pc: [], el: [], tracks: [] }
  const band = (ctx, node) => {
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3400
    node.connect(hp).connect(lp); return lp
  }
  /** 远端信号：300–3400 Hz 噪声，按音频时钟响一秒停一秒。返回输出节点和第一次「响」对应的 performance.now() */
  const farEnd = (ctx) => {
    const buf = ctx.createBuffer(1, 48000 * 4, 48000), d = buf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true
    const g = ctx.createGain(); g.gain.value = 0
    band(ctx, s).connect(g); s.start()
    const t0 = ctx.currentTime + 0.5, start = performance.now() + 500
    for (let k = 0; k < cycles + 1; k++) { g.gain.setValueAtTime(0.8, t0 + k * 2); g.gain.setValueAtTime(0, t0 + k * 2 + 1) }
    return { node: g, start }
  }
  const newCtx = async () => { const c = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }); made.ctx.push(c); await c.resume(); return c }
  const loopback = async (stream) => {
    const a = new RTCPeerConnection(), b = new RTCPeerConnection(); made.pc.push(a, b)
    a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate)
    b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate)
    const got = new Promise((r) => (b.ontrack = (e) => r(new MediaStream([e.track]))))
    stream.getTracks().forEach((t) => a.addTrack(t, stream))
    await a.setLocalDescription(await a.createOffer()); await b.setRemoteDescription(a.localDescription)
    await b.setLocalDescription(await b.createAnswer()); await a.setRemoteDescription(b.localDescription)
    return got
  }
  const cleanup = async () => {
    made.tracks.splice(0).forEach((t) => t.stop())
    made.el.splice(0).forEach((e) => { e.pause(); e.srcObject = null; e.remove() })
    made.pc.splice(0).forEach((p) => p.close())
    for (const c of made.ctx.splice(0)) await c.close().catch(() => {})
  }
  /** 按延迟 lag 把采样分成「响」和「停」，每个循环算一个差值（线性功率） */
  const split = (samples, start, lag, GUARD = 200) => {
    const on = [], off = []
    for (let k = SKIP; k < cycles; k++) { on.push([]); off.push([]) }
    for (const [t, p] of samples) {
      const x = t - start - lag, k = Math.floor(x / PERIOD), ph = x - k * PERIOD
      if (k < SKIP || k >= cycles) continue
      if (ph > GUARD && ph < PERIOD / 2 - GUARD) on[k - SKIP].push(p)
      else if (ph > PERIOD / 2 + GUARD && ph < PERIOD - GUARD) off[k - SKIP].push(p)
    }
    const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)
    const pOn = on.map(mean), pOff = off.map(mean), diff = pOn.map((v, i) => v - pOff[i])
    const m = mean(diff), se = Math.sqrt(mean(diff.map((v) => (v - m) ** 2)) / Math.max(1, diff.length - 1))
    return { on: mean(pOn), off: mean(pOff), diff: m, se, pOn, pOff }
  }
  let lag
  async function round(name, play, ec) {
    try {
      const gen = await newCtx()
      const dst = gen.createMediaStreamDestination()
      const remote = await loopback(dst.stream)
      const el = document.createElement('audio'); made.el.push(el); document.body.appendChild(el)
      el.srcObject = remote
      if (play === 'client') {
        const ctx = await newCtx()
        el.muted = true; el.volume = 0
        ctx.createMediaStreamSource(remote).connect(ctx.createGain()).connect(ctx.destination)
      }
      await el.play()
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ec, noiseSuppression: false, autoGainControl: false } })
      const track = mic.getAudioTracks()[0]; made.tracks.push(track)
      const m = await newCtx()
      const an = m.createAnalyser(); an.fftSize = 1024; band(m, m.createMediaStreamSource(mic)).connect(an)
      await sleep(300)
      const far = farEnd(gen); far.node.connect(dst)
      const buf = new Float32Array(an.fftSize), samples = [], end = far.start + cycles * PERIOD + 900
      while (performance.now() < end) {
        await sleep(20); an.getFloatTimeDomainData(buf)
        let s = 0; for (const v of buf) s += v * v
        samples.push([performance.now(), s / buf.length])
      }
      if (lag === undefined) {
        // 第一轮（不消回声）：找出从发出到麦克风录到的延迟，后面两轮沿用
        let best = -Infinity
        for (let l = 0; l <= 900; l += 20) { const r = split(samples, far.start, l, 0); if (r.diff > best) { best = r.diff; lag = l } } // 找延迟时不留边，峰值才准
      }
      return { name, lag, n: samples.length, mic: track.label, ec: track.getSettings().echoCancellation, ...split(samples, far.start, lag) }
    } catch (e) {
      return { name, error: String(e && e.name) + ': ' + String(e && e.message) }
    } finally { await cleanup(); await sleep(600) }
  }
  const rounds = []
  rounds.push(await round('1 不消回声', 'client', false))
  rounds.push(await round('2 客户端的方式', 'client', true))
  rounds.push(await round('3 对照：audio 元素', 'element', true))
  return { ua: navigator.userAgent, hidden: document.hidden, rounds }
}

const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json().catch(() => null)
if (!targets) { console.error(`连不上调试端口 ${port}：客户端要先带 --remote-debugging-port=${port} 启动`); process.exit(2) }
const target = targets.find((t) => t.type === 'page' && t.url.includes(match)) ?? targets.find((t) => t.type === 'page')
if (!target) { console.error('没找到页面'); process.exit(2) }
console.log('页面：', target.url)
console.log(`开始，约 ${Math.round((cycles * 2 + 4) * 3)} 秒，扬声器会一秒响一秒停…`)
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = () => bad(new Error('调试连接失败')) })
const result = await new Promise((done, bad) => {
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) d.result?.exceptionDetails ? bad(new Error(JSON.stringify(d.result.exceptionDetails))) : done(d.result.result.value) }
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(${inPage.toString()})(${cycles})`, awaitPromise: true, returnByValue: true, userGesture: true } }))
})
ws.close()

const dB = (p) => (10 * Math.log10(Math.max(p, 1e-12))).toFixed(1)
console.log(result.ua + (result.hidden ? '（注意：窗口是隐藏的，计时可能不准）' : ''))
for (const r of result.rounds) {
  if (r.error) { console.log(`${r.name}: 失败 ${r.error}`); continue }
  const c = 10 * Math.log10(Math.max(r.on, 1e-12) / Math.max(r.off, 1e-12))
  if (process.argv.includes('--verbose')) console.log('   每个循环 响/停：' + r.pOn.map((v, i) => `${dB(v)}/${dB(r.pOff[i])}`).join('  '))
  console.log(`${r.name}: 响 ${dB(r.on)} / 停 ${dB(r.off)} dBFS，响比停${c >= 0 ? '高' : '低'} ${Math.abs(c).toFixed(1)} dB（延迟 ${r.lag} ms，${r.n} 个采样，回声消除=${r.ec}，麦克风：${r.mic}）`)
}
const [raw, client, element] = result.rounds
if (result.rounds.some((r) => r.error)) { console.log('结论：有一轮没跑成，看上面的报错'); process.exit(1) }
// 回声 = 响的时候 − 停的时候（线性功率）。第 1 轮要明显测到回声（超过 3 倍误差，而且响比停至少高 1 dB），后面才有得比
if (!(raw.diff > 3 * raw.se && raw.diff > raw.off * 0.26)) {
  console.log('结论：测不出来。麦克风里分辨不出扬声器的声音（响和停差不到 1 dB）：可能戴着耳机、扬声器音量太小，或者麦克风/声卡自带回声消除。')
} else {
  console.log(`没消的时候回声是 ${dB(raw.diff)} dBFS，底噪 ${dB(raw.off)} dBFS`)
  // 开了回声消除以后还剩多少：按「差值 + 2 倍误差」算上限。回声消除在对方说话时会顺带压低底噪，差值可能是负的
  const judge = (r) => {
    const hi = r.diff + 2 * r.se, lo = r.diff - 2 * r.se
    const state = hi <= raw.diff * 0.5 ? 'ok' : lo >= raw.diff * 0.5 ? 'bad' : 'unsure'
    const text = state === 'ok' ? (lo > 0 ? `压掉约 ${(10 * Math.log10(raw.diff / r.diff)).toFixed(1)} dB` : (hi > 0 ? `消到分辨不出来了（至少压掉 ${(10 * Math.log10(raw.diff / hi)).toFixed(1)} dB）` : '消到分辨不出来了（响的时候比停的时候还安静，回声消除在工作）'))
      : state === 'bad' ? `基本没消（只少了 ${(10 * Math.log10(raw.diff / r.diff)).toFixed(1)} dB）` : '说不准（误差太大）'
    return { state, text }
  }
  const a = judge(client), b = judge(element)
  console.log(`客户端的方式：${a.text}`)
  console.log(`对照（audio 元素）：${b.text}`)
  if (a.state === 'ok') console.log('结论：客户端现在的播放方式，回声消除是起作用的。')
  else if (a.state === 'bad' && b.state === 'ok') console.log('结论：客户端现在的播放方式（WebAudio 混音）没被回声消除认到，对照方式可以。需要改播放方式。')
  else if (a.state === 'bad' && b.state === 'bad') console.log('结论：两种方式都没消掉，这台机器上回声消除本身不起作用（看麦克风/声卡设置）。')
  else console.log('结论：不够明确，建议把扬声器音量调大再测一次。')
}
