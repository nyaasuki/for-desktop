import { useMemo, useState } from 'react'
import { Gamepad2, Plus, X } from 'lucide-react'
import { getSettings, setSettings, useSettings } from '../lib/settings'
import { useGameDetect } from '../lib/games/detect'
import { HIDE_EXE, exeName } from '../lib/games'
import { isTauri } from '../lib/native'
import { Block, Row, Seg, Switch, btn, field } from '../components/form'
import { ACCENTS } from '../lib/settings'
import { CORNERS, type OverlayState } from '../lib/overlay'
import { OverlayView } from './overlay/OverlayView'

/* 设置 → 游戏：自动识别开关、现在认出的游戏、游戏内覆盖层、自己加的游戏、不显示的游戏 */

/** 覆盖层预览用的假人 */
const DEMO = [
  { id: 'a', name: '岛风', speaking: true, micOff: false, deaf: false },
  { id: 'b', name: '小夕', speaking: false, micOff: true, deaf: false },
  { id: 'c', name: '鸽子王', speaking: false, micOff: false, deaf: false },
  { id: 'd', name: '路人甲', speaking: false, micOff: true, deaf: true },
]

function OverlaySettings() {
  const s = useSettings()
  const demo: OverlayState = { people: DEMO, corner: s.overlayCorner, opacity: s.overlayOpacity, speakingOnly: s.overlaySpeakingOnly, accent: ACCENTS.find((a) => a.id === s.accent)?.hex ?? ACCENTS[0].hex }
  return (
    <Block title="游戏内覆盖层">
      <Row title="显示覆盖层" desc={isTauri ? '在语音里玩游戏时，游戏画面角落显示谁在说话' : '只有桌面版有'}>
        <Switch on={s.overlay} set={(v) => setSettings({ overlay: v })} label="显示覆盖层" />
      </Row>
      {s.overlay && (
        <>
          <Row title="位置">
            <Seg id="overlay-corner" value={s.overlayCorner} set={(v) => setSettings({ overlayCorner: v })} options={CORNERS.map((c) => ({ v: c.id, label: c.name }))} />
          </Row>
          <Row title="不透明度" desc={`${Math.round(s.overlayOpacity * 100)}%`}>
            <input type="range" aria-label="覆盖层不透明度" min={0.3} max={1} step={0.05} value={s.overlayOpacity} onChange={(e) => setSettings({ overlayOpacity: +e.target.value })}
              className="h-1.5 w-[220px] cursor-pointer accent-[var(--color-rose)]" />
          </Row>
          <Row title="只显示正在说话的人">
            <Switch on={s.overlaySpeakingOnly} set={(v) => setSettings({ overlaySpeakingOnly: v })} label="只显示正在说话的人" />
          </Row>
          <div className="pb-3.5">
            {/* 预览：一块假的游戏画面 */}
            <div aria-label="覆盖层预览" className="relative h-[190px] overflow-hidden rounded-[14px] bg-[linear-gradient(135deg,#2b3a4a,#4a3a52_55%,#6b4a3a)]">
              <div className="absolute inset-3"><OverlayView s={demo} height={166} /></div>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-faint">独占全屏的游戏上看不到，把游戏的显示模式改成「无边框窗口」就行。</p>
          </div>
        </>
      )}
    </Block>
  )
}

export function GameSettings() {
  const s = useSettings()
  const { game, procs } = useGameDetect()
  const [exe, setExe] = useState('')
  const [name, setName] = useState('')

  // 正在运行的程序，给「自己加」挑：按文件名去重，自己加过的不再列
  const running = useMemo(() => {
    const seen = new Map<string, string>()
    for (const p of procs) {
      const e = exeName(p)
      if (e && !seen.has(e) && !s.customGames.some((g) => g.exe === e)) seen.set(e, p)
    }
    return [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [procs, s.customGames])

  const add = () => {
    const n = name.trim()
    if (!exe || !n) return
    setSettings({ customGames: [...getSettings().customGames.filter((g) => g.exe !== exe), { exe, name: n.slice(0, 128) }] })
    setExe('')
    setName('')
  }
  const hide = (n: string) => setSettings({ hiddenGames: [...new Set([...getSettings().hiddenGames, n])] })

  return (
    <>
      <Block title="正在玩">
        <Row title="显示正在玩的游戏" desc="隐身时不会显示喵">
          <Switch on={s.gameDetect} set={(v) => setSettings({ gameDetect: v })} label="显示正在玩的游戏" />
        </Row>
        <Row title="现在" desc={!isTauri ? '只有桌面版能识别游戏。' : !s.gameDetect ? '已关闭。' : game ? `认出了 ${game.exe}${game.custom ? '（自己加的）' : ''}，大约 15 秒看一次。` : '没有认出你在玩什么。'}>
          {game && (
            <div className="flex shrink-0 items-center gap-2">
              <span className="well flex h-9 items-center gap-1.5 rounded-[11px] px-3 text-[13px] font-semibold"><Gamepad2 size={15} className="text-rose" />{game.name}</span>
              <button className={btn} onClick={() => game.custom
                ? setSettings({ customGames: getSettings().customGames.filter((g) => g.exe !== game.exe), hiddenGames: [...new Set([...getSettings().hiddenGames, HIDE_EXE + game.exe])] })
                : hide(game.name)}>不显示</button>
            </div>
          )}
        </Row>
      </Block>

      <OverlaySettings />

      <Block title="自己加的游戏">
        <Row title="添加" desc="自定义游戏状态">
        </Row>
        <div className="flex items-center gap-2 pb-3.5">
          <select aria-label="正在运行的程序" value={exe} onChange={(e) => setExe(e.target.value)} className={field.replace('w-full', '') + ' min-w-0 flex-1'} disabled={!running.length}>
            <option value="">{running.length ? '选一个正在运行的程序' : isTauri ? '读取中…' : '只有桌面版能用'}</option>
            {running.map(([e, p]) => <option key={e} value={e} title={p}>{e}</option>)}
          </select>
          <input aria-label="游戏名字" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }}
            placeholder="显示的名字" maxLength={128} className={field.replace('w-full', '') + ' w-[200px] shrink-0'} />
          <button className={btn + ' flex items-center gap-1'} disabled={!exe || !name.trim()} onClick={add}><Plus size={15} />添加</button>
        </div>
        {s.customGames.map((g) => (
          <Row key={g.exe} title={g.name} desc={g.exe}>
            <button className={btn + ' flex items-center gap-1'} onClick={() => setSettings({ customGames: getSettings().customGames.filter((x) => x.exe !== g.exe) })}><X size={14} />删除</button>
          </Row>
        ))}
      </Block>

      {s.hiddenGames.length > 0 && (
        <Block title="不显示的游戏">
          {s.hiddenGames.map((n) => (
            <Row key={n} title={n.startsWith(HIDE_EXE) ? `${n.slice(HIDE_EXE.length)}（这个程序）` : n}>
              <button className={btn} onClick={() => setSettings({ hiddenGames: getSettings().hiddenGames.filter((x) => x !== n) })}>恢复显示</button>
            </Row>
          ))}
        </Block>
      )}
    </>
  )
}
