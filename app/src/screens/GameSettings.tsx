import { useMemo, useState } from 'react'
import { Gamepad2, Plus, X } from 'lucide-react'
import { getSettings, setSettings, useSettings } from '../lib/settings'
import { useGameDetect } from '../lib/games/detect'
import { exeName } from '../lib/games'
import { isTauri } from '../lib/native'
import { Block, Row, Switch, btn, field } from '../components/form'

/* 设置 → 游戏：自动识别开关、现在认出的游戏、自己加的游戏、不显示的游戏 */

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
        <Row title="显示正在玩的游戏" desc="认出正在运行的游戏后，别人会在成员栏和资料卡里看到「正在玩 XXX」。只看程序的名字，不读别的东西；隐身时不会显示。">
          <Switch on={s.gameDetect} set={(v) => setSettings({ gameDetect: v })} label="显示正在玩的游戏" />
        </Row>
        <Row title="现在" desc={!isTauri ? '只有桌面版能识别游戏。' : !s.gameDetect ? '已关闭。' : game ? `认出了 ${game.exe}${game.custom ? '（自己加的）' : ''}，大约 15 秒看一次。` : '没认出正在玩的游戏，大约 15 秒看一次。'}>
          {game && (
            <div className="flex shrink-0 items-center gap-2">
              <span className="well flex h-9 items-center gap-1.5 rounded-[11px] px-3 text-[13px] font-semibold"><Gamepad2 size={15} className="text-rose" />{game.name}</span>
              <button className={btn} onClick={() => game.custom ? setSettings({ customGames: getSettings().customGames.filter((g) => g.exe !== game.exe) }) : hide(game.name)}>不显示</button>
            </div>
          )}
        </Row>
      </Block>

      <Block title="自己加的游戏">
        <Row title="添加" desc="表里没有的游戏（比如国服客户端、独立小游戏）：先把游戏打开，在这里选它的程序，再起个名字。">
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
            <Row key={n} title={n}>
              <button className={btn} onClick={() => setSettings({ hiddenGames: getSettings().hiddenGames.filter((x) => x !== n) })}>恢复显示</button>
            </Row>
          ))}
        </Block>
      )}
    </>
  )
}
