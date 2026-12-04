import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { Dialog } from '@base-ui/react/dialog'
import {
  Bell, Check, ChevronsUpDown, Globe, Info, Keyboard, LogOut, Mic, Palette, Shield, User, X,
} from 'lucide-react'
import { people } from './data'
import { Avatar, DotWave, cx, soft, spring } from './ui'

/*
  设置窗口：左边分组导航，右边内容；切换时内容轻微滑入。
  做了：我的账号、语音与视频、通知、外观、语言、快捷键、关于；隐私和服务器设置先占位。
*/

const nav = [
  { group: '用户设置', items: [
    { id: 'account', label: '我的账号', icon: User },
    { id: 'privacy', label: '隐私与安全', icon: Shield },
  ] },
  { group: '应用设置', items: [
    { id: 'voice', label: '语音与视频', icon: Mic },
    { id: 'notify', label: '通知', icon: Bell },
    { id: 'look', label: '外观', icon: Palette },
    { id: 'lang', label: '语言', icon: Globe },
    { id: 'keys', label: '快捷键', icon: Keyboard },
  ] },
  { group: '', items: [{ id: 'about', label: '关于', icon: Info }] },
]

/* ---------- 小控件 ---------- */

export function Switch({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => set(!on)}
      className={cx('relative h-[26px] w-[44px] shrink-0 rounded-full transition-colors duration-200', on ? 'bg-rose' : 'bg-[#dcd8d3]')}>
      <motion.span layout transition={spring} className="absolute top-[3px] size-5 rounded-full bg-white shadow-[0_1px_3px_rgb(60_50_40/.3)]"
        style={{ left: on ? 21 : 3 }} />
    </button>
  )
}

export function Seg({ value, set, options }: { value: string; set: (v: string) => void; options: { v: string; label: ReactNode; hint?: string }[] }) {
  return (
    <LayoutGroup id={'seg-' + options.map((o) => o.v).join()}>
      <div className="well inline-flex gap-1 rounded-[13px] p-1">
        {options.map((o) => (
          <button key={o.v} onClick={() => set(o.v)} className={cx('relative h-8 rounded-[10px] px-3 text-[13px] font-semibold transition-colors', value === o.v ? 'text-rose-deep' : 'text-sub hover:text-ink')}>
            {value === o.v && <motion.span layoutId="pill" transition={spring} className="raised absolute inset-0 rounded-[10px]" />}
            <span className="relative flex items-center gap-1.5">{o.label}{o.hint && <span className="rounded bg-rose-soft px-1 font-mono text-[9.5px] text-rose-deep">{o.hint}</span>}</span>
          </button>
        ))}
      </div>
    </LayoutGroup>
  )
}

export function Dropdown({ value, set, options }: { value: string; set: (v: string) => void; options: string[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('mousedown', off); return () => window.removeEventListener('mousedown', off)
  }, [open])
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} className="well flex h-10 w-full items-center gap-2 rounded-[12px] px-3 text-left text-[13.5px]">
        <span className="flex-1 truncate">{value}</span><ChevronsUpDown size={15} className="text-faint" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -4, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.98 }} transition={{ duration: 0.14 }}
            className="raised absolute inset-x-0 top-11 z-10 rounded-[14px] p-1.5">
            {options.map((o) => (
              <button key={o} onClick={() => { set(o); setOpen(false) }}
                className={cx('flex h-9 w-full items-center gap-2 rounded-[10px] px-2.5 text-left text-[13.5px]', o === value ? 'text-rose-deep' : 'text-ink hover:bg-rose-soft/60')}>
                <span className="flex-1 truncate">{o}</span>{o === value && <Check size={15} />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function Slider({ value, set, suffix = '%' }: { value: number; set: (v: number) => void; suffix?: string }) {
  return (
    <div className="flex items-center gap-3">
      <input type="range" min={0} max={200} value={value} onChange={(e) => set(+e.target.value)} className="h-1.5 flex-1 cursor-pointer accent-rose" />
      <span className="w-12 text-right font-mono text-[12px] text-sub tabular-nums">{value}{suffix}</span>
    </div>
  )
}

export function Row({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold">{title}</div>
        {desc && <div className="mt-0.5 text-[12.5px] leading-relaxed text-faint">{desc}</div>}
      </div>
      {children}
    </div>
  )
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-1 font-mono text-[11px] font-semibold tracking-wider text-faint">{title}</div>
      <div className="divide-y divide-[#ebe8e3]">{children}</div>
    </section>
  )
}

/* ---------- 各页 ---------- */

function Account({ onLogout }: { onLogout: () => void }) {
  return (
    <>
      <div className="raised mb-6 overflow-hidden rounded-[22px]">
        <div className="relative h-[84px] bg-[#f4b3c3]"><div className="dots-rose fade-l absolute inset-y-0 right-0 w-[70%] opacity-60" /></div>
        <div className="flex items-end gap-4 px-5 pb-4">
          <div className="-mt-9 rounded-full bg-[#fbfaf8] p-1"><Avatar p={people.me} size={76} /></div>
          <div className="flex-1 pb-1">
            <div className="text-[19px] font-bold text-rose-deep">岛风</div>
            <div className="font-mono text-[12px] text-faint">daofeng#0721</div>
          </div>
          <button className="mb-1 h-9 rounded-[11px] bg-rose px-4 text-[13px] font-semibold text-white hover:brightness-105">编辑个人资料</button>
        </div>
      </div>
      <Block title="账号信息">
        <Row title="用户名" desc="daofeng#0721"><button className="well h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub">修改</button></Row>
        <Row title="邮箱" desc="d•••••@mail.nyaasuki.com"><button className="well h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub">显示</button></Row>
        <Row title="密码" desc="上次修改：3 个月前"><button className="well h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub">修改密码</button></Row>
        <Row title="两步验证" desc="登录时需要验证器 App 里的 6 位数字"><button className="well h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub">开启</button></Row>
      </Block>
      <Block title="当前登录">
        <Row title="Windows 桌面端 · 这台电脑" desc="杭州 · 刚刚活跃"><span className="rounded-md bg-[#e3f3ec] px-2 py-0.5 font-mono text-[11px] font-semibold text-mint">当前</span></Row>
        <Row title="Edge 浏览器" desc="杭州 · 2 天前"><button className="h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-rose-deep hover:bg-rose-soft">退出</button></Row>
      </Block>
      <button onClick={onLogout} className="flex h-10 items-center gap-2 rounded-[12px] px-4 text-[13.5px] font-semibold text-rose-deep ring-1 ring-[#f0b7c6] hover:bg-rose-soft">
        <LogOut size={16} />退出登录
      </button>
    </>
  )
}

function VoiceSettings() {
  const [input, setInput] = useState('麦克风 (Razer Seiren Mini)')
  const [output, setOutput] = useState('耳机 (USB Audio Device)')
  const [inVol, setInVol] = useState(100)
  const [outVol, setOutVol] = useState(85)
  const [nr, setNr] = useState('dfn')
  const [echo, setEcho] = useState(true)
  const [agc, setAgc] = useState(false)
  const [mode, setMode] = useState('vad')
  const [testing, setTesting] = useState(false)
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4">
        <div>
          <div className="mb-1.5 text-[13px] font-semibold text-sub">输入设备</div>
          <Dropdown value={input} set={setInput} options={['默认设备', '麦克风 (Razer Seiren Mini)', '麦克风阵列 (Realtek Audio)', '耳机麦克风 (USB Audio Device)']} />
          <div className="mt-3"><Slider value={inVol} set={setInVol} /></div>
        </div>
        <div>
          <div className="mb-1.5 text-[13px] font-semibold text-sub">输出设备</div>
          <Dropdown value={output} set={setOutput} options={['默认设备', '耳机 (USB Audio Device)', '扬声器 (Realtek Audio)', 'DELL U2723QE (NVIDIA)']} />
          <div className="mt-3"><Slider value={outVol} set={setOutVol} /></div>
        </div>
      </div>

      <div className="lcd mb-6 flex items-center gap-4 rounded-[18px] p-4">
        <div className="flex-1">
          <div className="mb-2 font-mono text-[10.5px] tracking-wider text-faint">麦克风测试{testing && <span className="ml-2 text-rose">● 正在收音，说句话试试</span>}</div>
          <DotWave live={testing} cols={44} />
        </div>
        <button onClick={() => setTesting(!testing)} className={cx('h-10 rounded-[12px] px-4 text-[13px] font-semibold', testing ? 'bg-rose text-white' : 'raised text-ink')}>{testing ? '停止' : '开始测试'}</button>
      </div>

      <Block title="降噪">
        <div className="py-3.5">
          <Seg value={nr} set={setNr} options={[{ v: 'off', label: '关闭' }, { v: 'browser', label: '系统自带' }, { v: 'rnnoise', label: 'RNNoise' }, { v: 'dfn', label: 'DeepFilterNet', hint: '推荐' }]} />
          <div className="mt-2.5 text-[12.5px] leading-relaxed text-faint">
            {nr === 'dfn' ? '效果最好，键盘声、风扇声基本听不到；CPU 占用比 RNNoise 高，延迟约 40 ms。'
              : nr === 'rnnoise' ? '轻量，适合配置较低的电脑。' : nr === 'browser' ? '用 Windows 自带的降噪，效果一般。' : '不做降噪，原声发送。'}
          </div>
        </div>
        <Row title="回声消除" desc="外放时防止别人听到自己的声音"><Switch on={echo} set={setEcho} /></Row>
        <Row title="自动增益" desc="自动把声音调到合适的音量"><Switch on={agc} set={setAgc} /></Row>
      </Block>

      <Block title="说话方式">
        <div className="py-3.5"><Seg value={mode} set={setMode} options={[{ v: 'vad', label: '自动检测' }, { v: 'ptt', label: '按键说话' }]} /></div>
        <AnimatePresence initial={false}>
          {mode === 'ptt' && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={soft} className="overflow-hidden">
              <Row title="按键" desc="按住时说话，松开后延迟 0.2 秒关麦"><span className="well rounded-[10px] px-3 py-1.5 font-mono text-[12.5px] font-semibold">Ctrl + `</span></Row>
            </motion.div>
          )}
        </AnimatePresence>
      </Block>
    </>
  )
}

function Notify() {
  const [a, setA] = useState(true); const [b, setB] = useState(true); const [c, setC] = useState(true); const [d, setD] = useState(false)
  return (
    <Block title="桌面通知">
      <Row title="系统通知" desc="用 Windows 通知中心弹出新消息"><Switch on={a} set={setA} /></Row>
      <Row title="提示音" desc="收到消息、有人加入语音时播放声音"><Switch on={b} set={setB} /></Row>
      <Row title="任务栏闪烁" desc="窗口不在前台时，任务栏图标闪烁并显示未读数"><Switch on={c} set={setC} /></Row>
      <Row title="只在被 @ 时通知" desc="其他消息只显示未读数，不弹通知"><Switch on={d} set={setD} /></Row>
    </Block>
  )
}

function Look() {
  const [theme, setTheme] = useState('light')
  const [accent, setAccent] = useState('#e0567a')
  const [size, setSize] = useState(100)
  const [motionOn, setMotionOn] = useState(true)
  const [dense, setDense] = useState(false)
  return (
    <>
      <Block title="主题">
        <div className="py-3.5"><Seg value={theme} set={setTheme} options={[{ v: 'light', label: '浅色' }, { v: 'dark', label: '深色', hint: '待做' }, { v: 'system', label: '跟随系统' }]} /></div>
        <Row title="强调色" desc="按钮、未读、说话波纹的颜色">
          <div className="flex gap-2">
            {['#e0567a', '#e07b56', '#3aa57a', '#4f8ac9', '#8b6fd6'].map((c) => (
              <button key={c} onClick={() => setAccent(c)} className="relative grid size-7 place-items-center rounded-full" style={{ background: c }}>
                {accent === c && <motion.span layoutId="acc" transition={spring} className="absolute -inset-1 rounded-full ring-2" style={{ ['--tw-ring-color' as string]: c }} />}
              </button>
            ))}
          </div>
        </Row>
      </Block>
      <Block title="显示">
        <Row title="字号" desc="聊天消息的文字大小"><div className="w-[220px]"><Slider value={size} set={setSize} /></div></Row>
        <Row title="紧凑模式" desc="消息之间间距更小，一屏显示更多"><Switch on={dense} set={setDense} /></Row>
        <Row title="动效" desc="关掉后切换和弹出都没有动画"><Switch on={motionOn} set={setMotionOn} /></Row>
      </Block>
    </>
  )
}

function Lang() {
  const [lang, setLang] = useState('zh')
  const list = [{ v: 'zh', name: '简体中文', sub: 'Chinese (Simplified)', pct: 100 }, { v: 'zht', name: '繁體中文', sub: 'Chinese (Traditional)', pct: 92 }, { v: 'en', name: 'English', sub: '英语', pct: 100 }, { v: 'ja', name: '日本語', sub: '日语', pct: 78 }]
  return (
    <Block title="界面语言">
      {list.map((l) => (
        <button key={l.v} onClick={() => setLang(l.v)} className="flex w-full items-center gap-4 py-3 text-left">
          <span className={cx('grid size-5 place-items-center rounded-full ring-2 transition-colors', lang === l.v ? 'bg-rose ring-rose' : 'ring-[#d3d0cb]')}>{lang === l.v && <Check size={12} className="text-white" strokeWidth={3} />}</span>
          <span className="flex-1"><span className="text-[14px] font-semibold">{l.name}</span><span className="ml-2 text-[12.5px] text-faint">{l.sub}</span></span>
          <span className="flex w-[120px] items-center gap-2">
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e6e3de]"><span className="block h-full rounded-full bg-rose" style={{ width: l.pct + '%' }} /></span>
            <span className="w-9 text-right font-mono text-[11px] text-faint">{l.pct}%</span>
          </span>
        </button>
      ))}
    </Block>
  )
}

function Keys() {
  const keys = [['快速跳转', 'Ctrl K'], ['静音 / 取消静音', 'Ctrl Shift M'], ['关闭 / 开启声音', 'Ctrl Shift D'], ['按键说话', 'Ctrl `'], ['上一个 / 下一个频道', 'Alt ↑ / ↓'], ['打开设置', 'Ctrl ,'], ['标记已读', 'Esc']]
  return (
    <Block title="快捷键（窗口在后台时也有效的标了 全局）">
      {keys.map(([a, b], i) => (
        <Row key={a} title={a}>
          <span className="flex items-center gap-2">
            {i >= 1 && i <= 3 && <span className="rounded bg-rose-soft px-1.5 font-mono text-[10px] font-semibold text-rose-deep">全局</span>}
            <span className="well rounded-[10px] px-3 py-1.5 font-mono text-[12.5px] font-semibold">{b}</span>
          </span>
        </Row>
      ))}
    </Block>
  )
}

function About() {
  return (
    <>
      <div className="lcd mb-6 rounded-[20px] p-5">
        <div className="font-mono text-[28px] font-extrabold tracking-[0.2em] text-rose">STOAT</div>
        <div className="mt-1 font-mono text-[12px] text-sub">桌面端 2.0.0-原型 · Tauri 2 · WebView2</div>
      </div>
      <Block title="版本">
        <Row title="检查更新" desc="当前已是最新版本"><button className="well h-9 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub">立即检查</button></Row>
        <Row title="服务器" desc="chat2.nyaasuki.com · 后端 0.16.5"><span className="flex items-center gap-1.5 font-mono text-[11.5px] text-mint"><span className="size-1.5 rounded-full bg-mint" />已连接</span></Row>
        <Row title="开机自启" desc="登录 Windows 后自动打开并最小化到托盘"><Switch on set={() => {}} /></Row>
      </Block>
    </>
  )
}

function Placeholder() {
  return <div className="lcd grid h-[220px] place-items-center rounded-[20px] font-mono text-[12.5px] text-faint">原型里先略过这一页</div>
}

export function SettingsDialog({ open, setOpen, onLogout }: { open: boolean; setOpen: (v: boolean) => void; onLogout: () => void }) {
  const [page, setPage] = useState('voice')
  const title = nav.flatMap((g) => g.items).find((i) => i.id === page)!.label
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 bg-[#d9d6d1]/55 backdrop-blur-[6px] transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 flex h-[min(680px,88vh)] w-[min(960px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[30px] bg-shell shadow-[0_30px_80px_-24px_rgb(60_50_40/.5)] ring-1 ring-black/5 outline-none transition-[scale,opacity] duration-250 ease-[cubic-bezier(.2,.9,.3,1.15)] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0">
          <Dialog.Title className="sr-only">设置</Dialog.Title>
          <nav className="flex w-[232px] shrink-0 flex-col gap-4 overflow-y-auto p-4">
            <div className="px-2 pt-1 font-mono text-[12px] font-bold tracking-[0.2em] text-rose">SETTINGS</div>
            <LayoutGroup id="settings-nav">
              {nav.map((g, gi) => (
                <div key={gi}>
                  {g.group && <div className="mb-1 px-2 text-[12px] font-semibold text-faint">{g.group}</div>}
                  {g.items.map((it) => (
                    <button key={it.id} onClick={() => setPage(it.id)}
                      className={cx('relative flex h-9 w-full items-center gap-2.5 rounded-xl px-3 text-[13.5px] transition-colors', page === it.id ? 'font-semibold text-ink' : 'text-sub hover:text-ink')}>
                      {page === it.id && <motion.span layoutId="set-pill" transition={spring} className="raised absolute inset-0 rounded-xl" />}
                      <it.icon size={16} className={cx('relative', page === it.id ? 'text-rose' : 'text-faint')} />
                      <span className="relative">{it.label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </LayoutGroup>
          </nav>
          <div className="raised m-2 ml-0 flex min-w-0 flex-1 flex-col rounded-[24px]">
            <header className="flex h-16 shrink-0 items-center px-7">
              <AnimatePresence mode="wait">
                <motion.h2 key={page} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }} className="text-[18px] font-bold">{title}</motion.h2>
              </AnimatePresence>
              <div className="flex-1" />
              <Dialog.Close className="flex items-center gap-2 rounded-[11px] px-2.5 py-1.5 text-sub hover:bg-black/[0.05] hover:text-ink">
                <span className="font-mono text-[11px] text-faint">ESC</span><X size={17} />
              </Dialog.Close>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
              <AnimatePresence mode="wait">
                <motion.div key={page} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18 }}>
                  {page === 'account' ? <Account onLogout={onLogout} /> : page === 'voice' ? <VoiceSettings /> : page === 'notify' ? <Notify />
                    : page === 'look' ? <Look /> : page === 'lang' ? <Lang /> : page === 'keys' ? <Keys /> : page === 'about' ? <About /> : <Placeholder />}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}


