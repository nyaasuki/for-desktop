import { useEffect, useRef, useState } from 'react'
import { setSettings, useSettings, type NoiseMode, type ShareQuality } from '../lib/settings'
import { keyName, mouseCode, pausePtt } from '../lib/voice/ptt'
import { camError, shareQualities, useVoice } from '../lib/voice/voice'
import { DeepFilterNode } from '../lib/voice/deepfilter'
import { isTauri } from '../lib/native'
import { cx } from '../ui'
import { Block, Row, Seg, Switch, btn, field } from '../components/form'

/* 设置 → 语音和视频：设备、音量、降噪、按键说话、摄像头、屏幕共享 */

type Dev = { id: string; label: string }

function useDevices() {
  const [mics, setMics] = useState<Dev[]>([])
  const [outs, setOuts] = useState<Dev[]>([])
  const [cams, setCams] = useState<Dev[]>([])
  const [needPerm, setNeedPerm] = useState(false)
  const [needCamPerm, setNeedCamPerm] = useState(false)
  const load = async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const pick = (k: MediaDeviceKind) => all.filter((d) => d.kind === k && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `设备 ${i + 1}` }))
      setMics(pick('audioinput'))
      setOuts(pick('audiooutput'))
      setCams(pick('videoinput'))
      setNeedCamPerm(all.some((d) => d.kind === 'videoinput' && !d.label))
      // 没给过麦克风权限时拿不到设备名
      setNeedPerm(all.some((d) => d.kind === 'audioinput' && !d.label))
    } catch { /* 没有媒体设备 */ }
  }
  useEffect(() => {
    load()
    navigator.mediaDevices?.addEventListener('devicechange', load)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load)
  }, [])
  const ask = async () => {
    try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()) } catch { /* 拒绝了 */ }
    load()
  }
  const askCam = async () => {
    try { (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop()) } catch { /* 拒绝了 */ }
    load()
  }
  return { mics, outs, cams, needPerm, needCamPerm, ask, askCam }
}

function Slider({ value, set, max = 2, label }: { value: number; set: (v: number) => void; max?: number; label: string }) {
  return (
    <div className="flex w-[260px] shrink-0 items-center gap-3">
      <input type="range" aria-label={label} min={0} max={max} step={0.01} value={value} onChange={(e) => set(+e.target.value)}
        className="h-1.5 flex-1 cursor-pointer accent-[var(--color-rose)]" />
      <span className="w-11 text-right font-mono text-[12px] text-sub tabular-nums">{Math.round(value * 100)}%</span>
    </div>
  )
}

/** 麦克风测试：直接听麦克风（经过当前降噪设置），显示电平；可以选择回放给自己听 */
function MicTest() {
  const s = useSettings()
  const [on, setOn] = useState(false)
  const [level, setLevel] = useState(0)
  const [loop, setLoop] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const loopRef = useRef<GainNode | null>(null)
  useEffect(() => { if (loopRef.current) loopRef.current.gain.value = loop ? 1 : 0 }, [loop])
  useEffect(() => {
    if (!on) { setLevel(0); return }
    let stop = false
    let raf = 0
    let stream: MediaStream | undefined
    const ctx = new AudioContext({ sampleRate: 48000 })
    ;(async () => {
      try {
        const got = await navigator.mediaDevices.getUserMedia({ audio: {
          deviceId: s.micId ? { exact: s.micId } : undefined, echoCancellation: s.echoCancellation, autoGainControl: s.autoGain, noiseSuppression: s.noise === 'browser',
        } })
        // 这一轮已经停了（关掉设置、停止测试、换了设备）：迟到的麦克风马上关掉
        if (stop) { got.getTracks().forEach((t) => t.stop()); return }
        stream = got
        const src = ctx.createMediaStreamSource(stream)
        const gain = ctx.createGain()
        gain.gain.value = s.inputVolume
        let head: AudioNode = src
        if (s.noise === 'deepfilter') {
          try { const n = await DeepFilterNode.create(ctx); await n.ready; if (stop) return; head = src.connect(n); setNote('DeepFilterNet 降噪中') }
          catch { if (!stop) setNote('DeepFilterNet 没启动，听到的是原声') }
        } else setNote(null)
        if (stop) return
        head.connect(gain)
        const an = ctx.createAnalyser()
        an.fftSize = 1024
        gain.connect(an)
        const back = ctx.createGain()
        back.gain.value = loop ? 1 : 0
        loopRef.current = back
        gain.connect(back).connect(ctx.destination)
        const buf = new Float32Array(an.fftSize)
        const tick = () => {
          an.getFloatTimeDomainData(buf)
          let sum = 0
          for (const x of buf) sum += x * x
          const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9)
          setLevel(Math.max(0, Math.min(1, (db + 60) / 60)))
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (e) {
        // 旧的一轮失败了不管：别把新的一轮关掉
        if (stop) return
        setNote((e as Error).name === 'NotAllowedError' ? '没有麦克风权限' : '麦克风打不开')
        setOn(false)
      }
    })()
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); loopRef.current = null; void ctx.close().catch(() => {}) }
    // 设置一改就重开测试，用最新的设备和降噪
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, s.micId, s.noise, s.echoCancellation, s.autoGain, s.inputVolume])
  const cols = 32
  return (
    <div className="py-3.5">
      <div className="flex items-center gap-3">
        <button className={cx(btn, on && '!text-rose-deep')} onClick={() => setOn(!on)}>{on ? '停止测试' : '测试麦克风'}</button>
        {on && <label className="flex items-center gap-2 text-[12.5px] text-sub"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} className="accent-[var(--color-rose)]" />把声音放给我听（戴耳机）</label>}
        {note && <span className="text-[12px] text-faint">{note}</span>}
      </div>
      <div className="lcd mt-3 flex h-9 items-center gap-[3px] rounded-[12px] px-3" aria-hidden="true">
        {Array.from({ length: cols }).map((_, i) => (
          <i key={i} className="block h-3 flex-1 rounded-full transition-colors duration-75" style={{ background: i / cols < level ? (i / cols > 0.8 ? 'var(--color-rose)' : 'var(--color-rose-pale)') : 'color-mix(in srgb, var(--color-ink) 10%, transparent)' }} />
        ))}
      </div>
    </div>
  )
}

/** 摄像头预览：只在本机看，不发出去；左右镜像 */
function CamTest() {
  const s = useSettings()
  const [on, setOn] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!on) return
    let stream: MediaStream | undefined
    let stop = false
    setNote(null)
    navigator.mediaDevices.getUserMedia({ video: { deviceId: s.camId ? { exact: s.camId } : undefined, width: 1280, height: 720 } })
      .then((st) => { if (stop) { st.getTracks().forEach((t) => t.stop()); return } stream = st; if (ref.current) ref.current.srcObject = st })
      .catch((e) => { setNote(camError(e)); setOn(false) })
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [on, s.camId])
  return (
    <div className="py-3.5">
      <div className="flex items-center gap-3">
        <button className={cx(btn, on && '!text-rose-deep')} onClick={() => setOn(!on)}>{on ? '关掉预览' : '预览摄像头'}</button>
        {note && <span className="text-[12px] text-rose-deep">{note}</span>}
      </div>
      {on && (
        <div className="lcd relative mt-3 aspect-video w-[360px] overflow-hidden rounded-[16px]">
          <video ref={ref} aria-label="摄像头预览" autoPlay playsInline muted className="absolute inset-0 size-full -scale-x-100 object-cover" />
        </div>
      )}
    </div>
  )
}

/** 录按键：点一下，然后按键盘上的键或鼠标侧键 */
function KeyRecorder() {
  const s = useSettings()
  const [rec, setRec] = useState(false)
  useEffect(() => {
    if (!rec) return
    pausePtt(true)
    const done = (code: string) => { setSettings({ pttKey: code }); setRec(false) }
    const kd = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); if (e.code === 'Escape') setRec(false); else done(e.code) }
    const md = (e: MouseEvent) => { const c = mouseCode(e.button); if (c) { e.preventDefault(); done(c) } }
    window.addEventListener('keydown', kd, true)
    window.addEventListener('mousedown', md, true)
    return () => { pausePtt(false); window.removeEventListener('keydown', kd, true); window.removeEventListener('mousedown', md, true) }
  }, [rec])
  return (
    <button onClick={() => setRec(true)} className={cx('well h-9 min-w-[140px] rounded-[11px] px-3.5 font-mono text-[13px] font-semibold outline-none', rec ? 'text-rose-deep shadow-[0_0_0_1.5px_var(--color-rose)]' : 'text-ink')}>
      {rec ? '按下一个键…（Esc 取消）' : keyName(s.pttKey)}
    </button>
  )
}

export function VoiceSettings() {
  const s = useSettings()
  const v = useVoice()
  const d = useDevices()
  return (
    <>
      <Block title="设备">
        <Row title="麦克风" desc={d.needPerm ? <>还没有麦克风权限，看不到设备名。<button className="text-link hover:underline" onClick={d.ask}>允许</button></> : undefined}>
          <select aria-label="麦克风" value={s.micId} onChange={(e) => setSettings({ micId: e.target.value })} className={cx(field.replace('w-full', ''), 'w-[260px] shrink-0')}>
            <option value="">系统默认</option>
            {d.mics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Row>
        <Row title="扬声器 / 耳机">
          <select aria-label="扬声器" value={s.speakerId} onChange={(e) => setSettings({ speakerId: e.target.value })} className={cx(field.replace('w-full', ''), 'w-[260px] shrink-0')}>
            <option value="">系统默认</option>
            {d.outs.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Row>
        <Row title="输入音量" desc="别人听到你的声音有多大"><Slider label="输入音量" value={s.inputVolume} set={(x) => setSettings({ inputVolume: x })} /></Row>
        <Row title="输出音量" desc="你听到别人的声音有多大；单独调某个人在语音画面里右键他"><Slider label="输出音量" value={s.outputVolume} set={(x) => setSettings({ outputVolume: x })} /></Row>
        <MicTest />
      </Block>

      <Block title="降噪">
        <Row title="降噪方式" desc={s.noise === 'deepfilter' ? <>AI降噪，开我就对了{v.dfn === 'failed' && <span className="text-rose-deep">；这台电脑上没能启动，现在是原声</span>}</> : s.noise === 'browser' ? 'WebView2 自带的降噪，轻量但效果一般' : '不处理，原声发出去'}>
          <Seg<NoiseMode> id="noise" value={s.noise} set={(x) => setSettings({ noise: x })} options={[{ v: 'off', label: '关闭' }, { v: 'browser', label: '系统自带' }, { v: 'deepfilter', label: 'DeepFilterNet' }]} />
        </Row>
        <Row title="回声消除" desc="用外放时开着，不然别人会听到自己的回声"><Switch label="回声消除" on={s.echoCancellation} set={(x) => setSettings({ echoCancellation: x })} /></Row>
        <Row title="自动增益" desc="自动把忽大忽小的声音拉到差不多的音量"><Switch label="自动增益" on={s.autoGain} set={(x) => setSettings({ autoGain: x })} /></Row>
      </Block>

      <Block title="说话方式">
        <Row title="模式" desc={s.ptt ? '按住下面的键才会发出声音' : '检测到声音就自动发出去'}>
          <Seg<'voice' | 'ptt'> id="ptt" value={s.ptt ? 'ptt' : 'voice'} set={(x) => setSettings({ ptt: x === 'ptt' })} options={[{ v: 'voice', label: '自动检测' }, { v: 'ptt', label: '按键说话' }]} />
        </Row>
        {s.ptt && (
          <>
            <Row title="按键" desc={isTauri ? '窗口在后台、在游戏里也能用，这个键在别的程序里照常起作用' : '浏览器里只有窗口在前台时有效'}><KeyRecorder /></Row>
            <Row title="松开后延迟" desc="松开键后再过这么久才关麦，免得最后一个字被吃掉">
              <div className="flex w-[260px] items-center gap-3">
                <input type="range" aria-label="松开后延迟" min={0} max={1000} step={20} value={s.pttRelease} onChange={(e) => setSettings({ pttRelease: +e.target.value })} className="h-1.5 flex-1 cursor-pointer accent-[var(--color-rose)]" />
                <span className="w-14 text-right font-mono text-[12px] text-sub tabular-nums">{s.pttRelease} ms</span>
              </div>
            </Row>
          </>
        )}
      </Block>

      <Block title="摄像头">
        <Row title="摄像头" desc={d.needCamPerm ? <>还没有摄像头权限，看不到设备名。<button className="text-link hover:underline" onClick={d.askCam}>允许</button></> : '在语音频道和通话里点摄像头按钮打开，别人就能看到你'}>
          <select aria-label="摄像头" value={s.camId} onChange={(e) => setSettings({ camId: e.target.value })} className={cx(field.replace('w-full', ''), 'w-[260px] shrink-0')}>
            <option value="">系统默认</option>
            {d.cams.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Row>
        <CamTest />
      </Block>

      <Block title="屏幕共享">
        <Row title="清晰度" desc="看文字、代码选「原画」；打游戏、看视频选 1080p">
          <Seg<ShareQuality> id="share" value={s.shareQuality} set={(x) => setSettings({ shareQuality: x })} options={shareQualities.map((q) => ({ v: q.id, label: q.label }))} />
        </Row>
        <Row title="同时共享声音" desc="共享整个屏幕或标签页时把电脑的声音也发出去"><Switch label="共享声音" on={s.shareAudio} set={(x) => setSettings({ shareAudio: x })} /></Row>
      </Block>

      <Block title="提示音">
        <Row title="语音提示音" desc="自己或别人进出频道、静音、关闭声音、开始共享、打电话等对方接时响"><Switch label="语音提示音" on={s.voiceSounds} set={(x) => setSettings({ voiceSounds: x })} /></Row>
      </Block>
    </>
  )
}
