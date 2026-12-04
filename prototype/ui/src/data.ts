/** game：桌面端检测到的正在玩的游戏（ago = 已经玩了多少秒） */
export type Game = { id: string; name: string; ago: number }
export type Person = { id: string; name: string; initial: string; color: string; status: 'online' | 'idle' | 'dnd' | 'offline'; activity?: string; role?: string; game?: Game }

export const people: Record<string, Person> = {
  me: { id: 'me', name: '岛风', initial: '岛', color: '#8b7bff', status: 'online', activity: '正在开黑', role: '管理员' },
  yuki: { id: 'yuki', name: '雪风', initial: '雪', color: '#f59e0b', status: 'online', game: { id: 'elden', name: '艾尔登法环', ago: 72 * 60 + 4 } },
  shigure: { id: 'shigure', name: '时雨', initial: '时', color: '#ec4899', status: 'idle', game: { id: 'stardew', name: '星露谷物语', ago: 23 * 60 } },
  yuudachi: { id: 'yuudachi', name: '夕立', initial: '夕', color: '#22d3ee', status: 'dnd', activity: '请勿打扰' },
  hibiki: { id: 'hibiki', name: '响', initial: '响', color: '#71717a', status: 'offline' },
  ikazuchi: { id: 'ikazuchi', name: '雷', initial: '雷', color: '#71717a', status: 'offline' },
}

/** 只出现在语音频道里的其他人（不进成员列表） */
const g = (id: string, name: string): Person => ({ id, name, initial: name[0], color: '', status: 'online' })
export const guests: Record<string, Person> = Object.fromEntries([
  g('inazuma', '电'), g('akatsuki', '晓'), g('kongou', '金刚'), g('haruna', '榛名'),
  g('mutsuki', '睦月'), g('kisaragi', '如月'), g('yayoi', '弥生'), g('uzuki', '卯月'),
  g('satsuki', '皋月'), g('nagatsuki', '长月'), g('fumizuki', '文月'), g('minazuki', '水无月'),
].map((p) => [p.id, p]))
export const person = (id: string): Person => people[id] ?? guests[id]

/** 语音频道里已经在的人（不含自己），ago = 已经聊了多少秒 */
export const voiceRooms: Record<string, { ppl: string[]; ago: number }> = {
  'v-game': { ppl: ['yuki', 'shigure'], ago: 42 * 60 + 13 },
  'v-radio': { ppl: ['inazuma', 'akatsuki', 'kongou', 'haruna'], ago: 68 * 60 + 40 },
  'v-study': { ppl: ['mutsuki', 'kisaragi', 'yayoi', 'uzuki', 'satsuki', 'nagatsuki', 'fumizuki', 'minazuki'], ago: 151 * 60 + 5 },
  'v-afk': { ppl: [], ago: 0 },
  'v-war': { ppl: [], ago: 0 },
}

export type Server = { id: string; name: string; initial: string; color?: string; unread?: boolean; mentions?: number }
export const servers: Server[] = [
  { id: 'nest', name: '岛风的小窝', initial: '窝', color: '#8b7bff' },
  { id: 'fleet', name: '舰队开黑', initial: '舰', color: '#f59e0b', unread: true },
  { id: 'photo', name: '摄影', initial: '影', color: '#34d399' },
  { id: 'intel', name: '游戏情报', initial: '游', color: '#ec4899', mentions: 2 },
  { id: 'book', name: '读书会', initial: '书', color: '#a78bfa' },
]

export type Channel = { id: string; name: string; kind: 'text' | 'voice'; topic?: string }
export const categories: { id: string; name: string; channels: Channel[] }[] = [
  { id: 'info', name: '信息', channels: [
    { id: 'notice', name: '公告', kind: 'text', topic: '服务器规则和更新说明' },
  ] },
  { id: 'chat', name: '聊天', channels: [
    { id: 'general', name: '闲聊', kind: 'text', topic: '随便聊，别刷屏' },
    { id: 'shots', name: '截图分享', kind: 'text', topic: '游戏截图、风景照都可以' },
    { id: 'help', name: '技术支持', kind: 'text', topic: '客户端和服务器问题' },
  ] },
  { id: 'captain', name: '舰长室', channels: [
    { id: 'war', name: '作战会议', kind: 'text', topic: '只有舰长和管理员能看到' },
    { id: 'v-war', name: '指挥频道', kind: 'voice' },
  ] },
  { id: 'voice', name: '语音', channels: [
    { id: 'v-game', name: '开黑语音', kind: 'voice' },
    { id: 'v-radio', name: '摸鱼电台', kind: 'voice' },
    { id: 'v-study', name: '自习室', kind: 'voice' },
    { id: 'v-afk', name: '挂机', kind: 'voice' },
  ] },
]

export type Msg = { id: string; author: string; time: string; text: string; code?: string; image?: string; reply?: string; reactions?: { emoji: string; count: number; mine?: boolean }[] }

export const initialMessages: Record<string, Msg[]> = {
  general: [
    { id: 'g1', author: 'yuki', time: '20:12', text: '新客户端的降噪是不是换成 DeepFilterNet 了？昨晚开黑完全听不到键盘声', image: '游戏截图 1920×1080', reactions: [{ emoji: '👍', count: 4, mine: true }, { emoji: '🎮', count: 2 }] },
    { id: 'g2', author: 'me', time: '20:14', reply: '雪风：新客户端的降噪是不是换成…', text: '对，默认就是高质量降噪。设置位置：', code: '设置 → 语音 → 降噪模式 = "高质量"' },
    { id: 'g3', author: 'shigure', time: '20:15', text: '右键菜单终于不是浏览器那个了 🎉' },
  ],
  war: [
    { id: 'w1', author: 'yuki', time: '18:05', text: '周六活动的分组先在这里定，别在闲聊里剧透 🤫' },
  ],
  notice: [
    { id: 'n1', author: 'me', time: '昨天', text: '服务器已迁移到 chat2.nyaasuki.com，旧地址不再使用。桌面端请更新到最新版。' },
  ],
  shots: [
    { id: 's1', author: 'yuudachi', time: '19:40', text: '今天的晚霞', image: '晚霞照片 4032×3024', reactions: [{ emoji: '😍', count: 3 }] },
  ],
  help: [],
  'dm-yuki': [
    { id: 'dy1', author: 'yuki', time: '19:40', text: '今晚还打吗？我把 DLC 的 boss 打到二阶段了' },
    { id: 'dy2', author: 'me', time: '19:42', text: '打！九点上线，我先把新客户端的语音测一下' },
    { id: 'dy3', author: 'yuki', time: '19:43', text: '好嘞，开直播给你们看 😎', reactions: [{ emoji: '🔥', count: 1, mine: true }] },
  ],
  'dm-shigure': [
    { id: 'ds1', author: 'shigure', time: '昨天', text: '星露谷的存档发你了，记得帮我浇水 🌱' },
    { id: 'ds2', author: 'me', time: '昨天', text: '收到～' },
  ],
  'dm-yuudachi': [
    { id: 'du1', author: 'yuudachi', time: '周一', text: 'poi！照片拍得怎么样？' },
  ],
}

/** 私信会话列表（unread = 未读条数） */
export const dms: { id: string; with: string; last: string; time: string; unread?: number }[] = [
  { id: 'dm-yuki', with: 'yuki', last: '好嘞，开直播给你们看 😎', time: '19:43', unread: 2 },
  { id: 'dm-shigure', with: 'shigure', last: '收到～', time: '昨天' },
  { id: 'dm-yuudachi', with: 'yuudachi', last: 'poi！照片拍得怎么样？', time: '周一' },
]

/** 好友：待处理的好友请求 */
export const pendingFriends: { id: string; name: string; initial: string; incoming: boolean }[] = [
  { id: 'kongou', name: '金刚', initial: '金', incoming: true },
  { id: 'akatsuki', name: '晓', initial: '晓', incoming: false },
]

export const serverIcons: Record<string, string> = {
  nest: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22a%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23ffd1dc%22/%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23f48fab%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22url%28%23a%29%22/%3E%3Ccircle%20cx%3D%2242%22%20cy%3D%2222%22%20r%3D%228%22%20fill%3D%22%23fff6e8%22/%3E%3Cpath%20d%3D%22M0%2046c10-4%2022-4%2032%200s22%204%2032%200v18H0z%22%20fill%3D%22%237cc6c9%22/%3E%3Cpath%20d%3D%22M14%2046c2-10%2010-14%2018-14s14%206%2016%2014z%22%20fill%3D%22%235c8f5a%22/%3E%3Cpath%20d%3D%22M30%2032v-8m0%200c-5%200-8%203-9%205m9-5c5%200%208%203%209%205%22%20stroke%3D%22%233e6b3d%22%20stroke-width%3D%222.5%22%20fill%3D%22none%22%20stroke-linecap%3D%22round%22/%3E%3C/svg%3E',
  fleet: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22b%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%221%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%232b3a67%22/%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23151c38%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22url%28%23b%29%22/%3E%3Cg%20fill%3D%22none%22%20stroke%3D%22%23ffd27a%22%20stroke-width%3D%223.5%22%20stroke-linecap%3D%22round%22%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2216%22%20r%3D%224.5%22/%3E%3Cpath%20d%3D%22M32%2021v28M22%2028h20M16%2038c2%208%208%2012%2016%2012s14-4%2016-12%22/%3E%3C/g%3E%3C/svg%3E',
  photo: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Cdefs%3E%3ClinearGradient%20id%3D%22c%22%20x1%3D%220%22%20y1%3D%220%22%20x2%3D%220%22%20y2%3D%221%22%3E%3Cstop%20offset%3D%220%22%20stop-color%3D%22%23ffb86b%22/%3E%3Cstop%20offset%3D%221%22%20stop-color%3D%22%23ff7a59%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22url%28%23c%29%22/%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2234%22%20r%3D%2211%22%20fill%3D%22%23fff1c9%22/%3E%3Cpath%20d%3D%22M0%2044l14-12%2012%2010%2012-14%2026%2022v14H0z%22%20fill%3D%22%236b3f5f%22/%3E%3Cpath%20d%3D%22M0%2052l18-10%2014%208%2014-6%2018%208v12H0z%22%20fill%3D%22%234a2a44%22/%3E%3C/svg%3E',
  intel: 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22%231f2a2e%22/%3E%3Cg%20fill%3D%22%235ee0b0%22%3E%3Crect%20x%3D%2217%22%20y%3D%2214%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2223%22%20y%3D%2214%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2229%22%20y%3D%2214%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2235%22%20y%3D%2214%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2241%22%20y%3D%2214%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2247%22%20y%3D%2214%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2211%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2217%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2223%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2229%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2235%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2241%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2247%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2253%22%20y%3D%2220%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%225%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2211%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2223%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2229%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2235%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2241%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2253%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2259%22%20y%3D%2226%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%225%22%20y%3D%2232%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2229%22%20y%3D%2232%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2235%22%20y%3D%2232%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2259%22%20y%3D%2232%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%225%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2211%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2223%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2229%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2235%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2241%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2253%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2259%22%20y%3D%2238%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2211%22%20y%3D%2244%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2217%22%20y%3D%2244%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2223%22%20y%3D%2244%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2241%22%20y%3D%2244%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2247%22%20y%3D%2244%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3Crect%20x%3D%2253%22%20y%3D%2244%22%20width%3D%224%22%20height%3D%224%22%20rx%3D%221%22/%3E%3C/g%3E%3C/svg%3E',
}
