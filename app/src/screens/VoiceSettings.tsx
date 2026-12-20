import { useEffect, useRef, useState } from 'react'
import { Select } from '../components/Select'
import { noDfn, setSettings, useSettings, type NoiseMode, type ShareQuality } from '../lib/settings'
import { canRecord, keyName, mouseCode, pausePtt } from '../lib/voice/ptt'
import { camError, macQuality, shareQualities, useVoice } from '../lib/voice/voice'
import { DeepFilterNode } from '../lib/voice/deepfilter'
import { isMacApp, isTauri } from '../lib/native'
import { cx } from '../ui'
import { Block, Row, Seg, Switch, btn } from '../components/form'
import { useDevices } from '../lib/devices'
import { usePhone } from '../lib/layout'

/* 设置 → 语音和视频：设备、音量、降噪、按键说话、摄像头、屏幕共享 */


function Slider({ value, set, max = 2, label }: { value: number; set: (v: number) => void; max?: number; label: string }) {
  const phone = usePhone()
  return (
    <div className={cx('flex shrink-0 items-center gap-3', phone ? 'w-full' : 'w-[260px]')}>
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
        <div className="lcd relative mt-3 aspect-video w-[360px] max-w-full overflow-hidden rounded-[16px]">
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
  // Windows 上按了 Win 键：不收，提示换一个（按下就弹开始菜单，没法当按键说话）
  const [winKey, setWinKey] = useState(false)
  useEffect(() => {
    if (!rec) return
    setWinKey(false)
    pausePtt(true)
    const done = (code: string) => { setSettings({ pttKey: code }); setRec(false) }
    const kd = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); if (e.code === 'Escape') setRec(false); else if (canRecord(e.code)) done(e.code); else setWinKey(true) }
    const md = (e: MouseEvent) => { const c = mouseCode(e.button); if (c) { e.preventDefault(); done(c) } }
    window.addEventListener('keydown', kd, true)
    window.addEventListener('mousedown', md, true)
    return () => { pausePtt(false); window.removeEventListener('keydown', kd, true); window.removeEventListener('mousedown', md, true) }
  }, [rec])
  return (
    <button onClick={() => setRec(true)} className={cx('well h-9 min-w-[140px] rounded-[11px] px-3.5 font-mono text-[13px] font-semibold outline-none', rec ? 'text-rose-deep shadow-[0_0_0_1.5px_var(--color-rose)]' : 'text-ink')}>
      {rec ? (winKey ? 'Win 键不能用，换一个键' : '按下一个键…（Esc 取消）') : keyName(s.pttKey)}
    </button>
  )
}

export function VoiceSettings() {
  const s = useSettings()
  const v = useVoice()
  const d = useDevices()
  // 手机上：下拉框和滑块占满一行；选不了输出设备（跟着系统走）、没有键盘（按键说话）、不能共享屏幕，这几项不显示
  const phone = usePhone()
  const selW = phone ? 'w-full' : 'w-[260px] shrink-0'
  // 摄像头设备选择和预览：手机上一直有；电脑上打开了「通话里显示摄像头」才有
  const cam = phone || s.camera
  return (
    <>
      <Block title="设备">
        <Row title="麦克风" desc={d.needPerm ? <>{isMacApp ? '这次打开后还没用过麦克风，看不到设备名。' : '还没有麦克风权限，看不到设备名。'}<button className="text-link hover:underline" onClick={d.ask}>{isMacApp ? '显示设备名' : '允许'}</button></> : undefined}>
          <Select label="麦克风" value={s.micId} onChange={(v) => setSettings({ micId: v })} className={selW}
            options={[{ value: '', label: '系统默认' }, ...d.mics.map((m) => ({ value: m.id, label: m.label }))]} />
        </Row>
        {!phone && <Row title="扬声器 / 耳机">
          <Select label="扬声器" value={s.speakerId} onChange={(v) => setSettings({ speakerId: v })} className={selW}
            options={[{ value: '', label: '系统默认' }, ...d.outs.map((m) => ({ value: m.id, label: m.label }))]} />
        </Row>}
        <Row title="输入音量" desc="别人听到你的声音有多大"><Slider label="输入音量" value={s.inputVolume} set={(x) => setSettings({ inputVolume: x })} /></Row>
        <Row title="输出音量" desc={phone ? '你听到别人的声音有多大；单独调某个人在语音画面里长按他' : '你听到别人的声音有多大；单独调某个人在语音画面里右键他'}><Slider label="输出音量" value={s.outputVolume} set={(x) => setSettings({ outputVolume: x })} /></Row>
        <MicTest />
      </Block>

      <Block title="降噪">
        <Row title="降噪方式" desc={s.noise === 'deepfilter' ? <>AI降噪，开我就对了{v.dfn === 'failed' && <span className="text-rose-deep">；这台电脑上没能启动，现在是原声</span>}</> : s.noise === 'browser' ? (isTauri ? 'WebView2 自带的降噪，轻量但效果一般' : '浏览器自带的降噪，轻量但效果一般') : '不处理，原声发出去'}>
          <Seg<NoiseMode> id="noise" value={s.noise} set={(x) => setSettings({ noise: x })} options={[{ v: 'off', label: '关闭' }, { v: 'browser', label: '系统自带' }, ...(noDfn ? [] : [{ v: 'deepfilter' as const, label: 'DeepFilterNet' }])]} />
        </Row>
        <Row title="回声消除" desc="用外放时开着，不然别人会听到自己的回声"><Switch label="回声消除" on={s.echoCancellation} set={(x) => setSettings({ echoCancellation: x })} /></Row>
        <Row title="自动增益" desc="自动把忽大忽小的声音拉到差不多的音量"><Switch label="自动增益" on={s.autoGain} set={(x) => setSettings({ autoGain: x })} /></Row>
      </Block>

      {/* 已经开着按键说话（比如在电脑宽度下开的）还是显示，好让人关掉 */}
      {(!phone || s.ptt) && <Block title="说话方式">
        <Row title="模式" desc={s.ptt ? '按住下面的键才会发出声音' : '检测到声音就自动发出去'}>
          <Seg<'voice' | 'ptt'> id="ptt" value={s.ptt ? 'ptt' : 'voice'} set={(x) => setSettings({ ptt: x === 'ptt' })} options={[{ v: 'voice', label: '自动检测' }, { v: 'ptt', label: '按键说话' }]} />
        </Row>
        {s.ptt && (
          <>
            <Row title="按键" desc={isMacApp ? '窗口在后台也能用，要在 系统设置 → 隐私与安全性 → 输入监控 里打开 Stoat，打开后重开 Stoat' : isTauri ? '窗口在后台、在游戏里也能用，这个键在别的程序里照常起作用' : '网页里只有页面在前台时有效，切到别的窗口、游戏里不管用'}><KeyRecorder /></Row>
            <Row title="松开后延迟" desc="松开键后再过这么久才关麦，免得最后一个字被吃掉">
              <div className={cx('flex items-center gap-3', phone ? 'w-full' : 'w-[260px]')}>
                <input type="range" aria-label="松开后延迟" min={0} max={1000} step={20} value={s.pttRelease} onChange={(e) => setSettings({ pttRelease: +e.target.value })} className="h-1.5 flex-1 cursor-pointer accent-[var(--color-rose)]" />
                <span className="w-14 text-right font-mono text-[12px] text-sub tabular-nums">{s.pttRelease} ms</span>
              </div>
            </Row>
          </>
        )}
      </Block>}

      <Block title="摄像头">
        {/* 手机布局里摄像头键一直在（手机不能共享屏幕），这个开关只管电脑 */}
        {!phone && <Row title="通话里显示摄像头" desc="打开后通话里有摄像头按钮，通话卡上的共享屏幕收进「⋯ 更多」"><Switch label="通话里显示摄像头" on={s.camera} set={(x) => setSettings({ camera: x })} /></Row>}
        {cam && <Row title="摄像头" desc={d.needCamPerm ? <>还没有摄像头权限，看不到设备名。<button className="text-link hover:underline" onClick={d.askCam}>允许</button></> : '在语音频道和通话里点摄像头按钮打开，别人就能看到你'}>
          <Select label="摄像头" value={s.camId} onChange={(v) => setSettings({ camId: v })} className={selW}
            options={[{ value: '', label: '系统默认' }, ...d.cams.map((m) => ({ value: m.id, label: m.label }))]} />
        </Row>}
        {cam && <CamTest />}
      </Block>

      {!phone && <Block title="屏幕共享">
        <Row title="清晰度">
          <Seg<ShareQuality> id="share" value={macQuality(s.shareQuality)} set={(x) => setSettings({ shareQuality: x })} options={shareQualities.map((q) => ({ v: q.id, label: q.label }))} />
        </Row>
        <Row title="同时共享声音" desc={isMacApp ? '共享整个屏幕时带上电脑播放的声音' : '允许共享窗口或屏幕的声音'}><Switch label="共享声音" on={s.shareAudio} set={(x) => setSettings({ shareAudio: x })} /></Row>
        {/* Mac 的 WebKit 不能编 AV1（M1 实测 encodingInfo 不支持），不给这个开关 */}
        {!isMacApp && <Row title="用 AV1 编码（实验性）" desc="启用 AV1 编码模式，该模式可以增加清晰度，但对于不支持的显卡会造成卡顿"><Switch label="用 AV1 编码" on={s.shareAv1} set={(x) => setSettings({ shareAv1: x })} /></Row>}
      </Block>}

      <Block title="提示音">
        <Row title="语音提示音" desc="自己或别人进出频道、静音、关闭声音、开始共享、开关背景音乐、打电话等对方接时响"><Switch label="语音提示音" on={s.voiceSounds} set={(x) => setSettings({ voiceSounds: x })} /></Row>
      </Block>
    </>
  )
}
