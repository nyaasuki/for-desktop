import type { User } from '../../stoat'

/*
  「正在玩」：别人的显示 + 识别自己正在玩的游戏。

  识别：Rust 那边列出正在运行的程序路径（list_processes），这里拿去和游戏表比对。
  游戏表是 Discord 公开的可识别游戏列表（经 arRPC，见 README），匹配规则也照 arRPC：
  - 表里只写文件名的，比文件名
  - 带 `/` 的，连同上一级目录一起比（比如 `games/starrail.exe`）
  - `>` 开头的必须完全一致
  另外补了一些国服客户端的程序名，和常见游戏的中文名。
*/

export type ActivityType = 'Playing' | 'Listening' | 'Watching'
export type Activity = { type?: ActivityType; name: string; application_id?: string; icon_url?: string; started_at?: string }

export const activityVerb: Record<ActivityType, string> = { Playing: '正在玩', Listening: '正在听', Watching: '正在看' }

/** 别人身上的「正在玩」（后端 fork 的 status.activity）。离线、隐身时服务器不会给 */
export function activityOf(u: User | undefined): Activity | undefined {
  if (!u?.online) return undefined
  const a = (u.status as { activity?: Activity } | undefined)?.activity
  return a?.name ? a : undefined
}

export function activityText(a: Activity) {
  return `${activityVerb[a.type ?? 'Playing'] ?? '正在玩'} ${a.name}`
}

/* ---------- 游戏表 ---------- */

type Entry = [name: string, exes: string[], steam?: string]

/** 国服 / 国内常见的程序名，表里没有 */
const EXTRA: Entry[] = [
  ['Genshin Impact', ['yuanshen.exe']],
  ['Honkai: Star Rail', ['starrail.exe']],
  ['Zenless Zone Zero', ['zenlesszonezero.exe']],
  ['HonkaiImpact 3rd', ['bh3.exe']],
  ['NARAKA: BLADEPOINT', ['narakabladepoint.exe'], '1203220'],
  ['Delta Force', ['deltaforceclient-win64-shipping.exe'], '2507950'],
  ['Arknights', ['arknights.exe']],
]

/** 表里的英文名 → 大家习惯叫的中文名 */
const ZH: Record<string, string> = {
  'Genshin Impact': '原神',
  'Honkai: Star Rail': '崩坏：星穹铁道',
  'Zenless Zone Zero': '绝区零',
  'HonkaiImpact 3rd': '崩坏3',
  'Wuthering Waves': '鸣潮',
  'Arknights': '明日方舟',
  'Arknights:Endfield': '明日方舟：终末地',
  'NARAKA: BLADEPOINT': '永劫无间',
  'Black Myth: Wukong': '黑神话：悟空',
  'League of Legends': '英雄联盟',
  "PLAYERUNKNOWN'S BATTLEGROUNDS": '绝地求生',
  'Delta Force': '三角洲行动',
  'Minecraft': '我的世界',
  'Onmyoji': '阴阳师',
  'Stardew Valley': '星露谷物语',
  'Terraria': '泰拉瑞亚',
  'Palworld': '幻兽帕鲁',
  'Hollow Knight': '空洞骑士',
  'Monster Hunter Wilds': '怪物猎人 荒野',
  'MONSTER HUNTER: WORLD': '怪物猎人：世界',
  'MONSTER HUNTER RISE': '怪物猎人：崛起',
  'Sekiro™: Shadows Die Twice': '只狼：影逝二度',
  'ELDEN RING': '艾尔登法环',
  'ELDEN RING NIGHTREIGN': '艾尔登法环 黑夜君临',
  'Grand Theft Auto V Legacy': 'GTA5',
  'Grand Theft Auto V Enhanced': 'GTA5 增强版',
  'Dota 2': 'DOTA2',
}

/** 游戏的英文名换成大家习惯叫的中文名（没有就原样） */
export const zhName = (n: string) => ZH[n] ?? n

/** 不是游戏、或者会误判的（比如 javaw.exe 什么 Java 程序都是） */
const BLOCK = /^>?javaw?\.exe$|driverbooster|(^|\/)[^/]*(setup|install|activation|crash|unins|redist|config)[^/]*\.exe$/

type Pat = { e: Entry; pat: string }
let table: Promise<Map<string, Pat[]>> | undefined

function load() {
  table ??= import('./detectable.json').then((m) => {
    const map = new Map<string, Pat[]>()
    for (const e of [...EXTRA, ...(m.default as Entry[])]) {
      for (const pat of e[1]) {
        if (BLOCK.test(pat)) continue
        const key = pat.replace(/^>/, '').split('/').pop()!
        const list = map.get(key)
        if (list) list.push({ e, pat })
        else map.set(key, [{ e, pat }])
      }
    }
    return map
  })
  return table
}

/** 一个程序路径可以拿去比的几种写法：文件名、上一级目录/文件名，再各去掉一次 64 / x64 之类的后缀 */
function variants(path: string) {
  const parts = path.toLowerCase().replace(/\\/g, '/').split('/').filter(Boolean)
  const out = [parts.slice(-1).join('/'), parts.slice(-2).join('/'), parts.slice(-3).join('/')]
  for (const strip of ['64', '.x64', 'x64', '_64']) out.push(...out.map((x) => x.replace(strip, '')))
  return [...new Set(out)]
}

/** path：识别到的那个进程的完整路径（拿不到完整路径时没有），查游戏什么时候开的用 */
export type Detected = { name: string; exe: string; path?: string; steam?: string; custom?: boolean }

/** 程序路径的文件名（小写） */
export const exeName = (path: string) => path.toLowerCase().replace(/\\/g, '/').split('/').pop() ?? ''

/** 从正在运行的程序里找出第一个认识的游戏。自己加的游戏优先；hidden 里的跳过 */
/** 「不显示」里按程序隐藏的一项：`exe:<程序名>`（别的项是游戏名） */
export const HIDE_EXE = 'exe:'

const fullPath = (p: string) => (/[\\/]/.test(p) ? p : undefined)

export async function matchGame(paths: string[], custom: { exe: string; name: string }[], hidden: string[]): Promise<Detected | undefined> {
  // 按程序隐藏的，自己加的和内置的都不认
  const hiddenExe = new Set(hidden.filter((h) => h.startsWith(HIDE_EXE)).map((h) => h.slice(HIDE_EXE.length)))
  paths = paths.filter((p) => !hiddenExe.has(exeName(p)))
  for (const p of paths) {
    const exe = exeName(p)
    const c = custom.find((g) => g.exe === exe)
    if (c && !hidden.includes(c.name)) return { name: c.name, exe, path: fullPath(p), custom: true }
  }
  const map = await load()
  for (const p of paths) {
    const [base, ...rest] = variants(p)
    for (const v of [base, ...rest]) {
      for (const { e, pat } of map.get(v.split('/').pop()!) ?? []) {
        const hit = pat.startsWith('>') ? v === base && pat.slice(1) === base : pat === v
        if (!hit) continue
        const name = ZH[e[0]] ?? e[0]
        if (hidden.includes(name)) continue
        return { name, exe: exeName(p), path: fullPath(p), steam: e[2] }
      }
    }
  }
  return undefined
}

/** 发给服务器的 activity。Steam 上的游戏带一张商店小图（国内 akamai 的 CDN 能打开） */
export function toActivity(g: Detected, since: Date): Activity {
  return {
    type: 'Playing',
    name: g.name.slice(0, 128),
    application_id: (g.steam ? `steam:${g.steam}` : `exe:${g.exe}`).slice(0, 64),
    icon_url: g.steam ? `https://cdn.akamai.steamstatic.com/steam/apps/${g.steam}/capsule_231x87.jpg` : undefined,
    started_at: since.toISOString(),
  }
}
