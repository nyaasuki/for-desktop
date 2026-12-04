export type Person = { id: string; name: string; initial: string; color: string; status: 'online' | 'idle' | 'dnd' | 'offline'; activity?: string; role?: string }

export const people: Record<string, Person> = {
  me: { id: 'me', name: '岛风', initial: '岛', color: '#8b7bff', status: 'online', activity: '正在开黑', role: '管理员' },
  yuki: { id: 'yuki', name: '雪风', initial: '雪', color: '#f59e0b', status: 'online', activity: '直播：艾尔登法环' },
  shigure: { id: 'shigure', name: '时雨', initial: '时', color: '#ec4899', status: 'idle' },
  yuudachi: { id: 'yuudachi', name: '夕立', initial: '夕', color: '#22d3ee', status: 'dnd', activity: '请勿打扰' },
  hibiki: { id: 'hibiki', name: '响', initial: '响', color: '#71717a', status: 'offline' },
  ikazuchi: { id: 'ikazuchi', name: '雷', initial: '雷', color: '#71717a', status: 'offline' },
}

export const servers = [
  { id: 'nest', name: '岛风的小窝', initial: '窝', color: '#8b7bff' },
  { id: 'fleet', name: '舰队开黑', initial: '舰', color: '#f59e0b', unread: true },
  { id: 'photo', name: '摄影', initial: '影', color: '#34d399' },
  { id: 'intel', name: '游戏情报', initial: '游', color: '#ec4899', mentions: 2 },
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
  { id: 'voice', name: '语音', channels: [
    { id: 'v-game', name: '开黑语音', kind: 'voice' },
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
  notice: [
    { id: 'n1', author: 'me', time: '昨天', text: '服务器已迁移到 chat2.nyaasuki.com，旧地址不再使用。桌面端请更新到最新版。' },
  ],
  shots: [
    { id: 's1', author: 'yuudachi', time: '19:40', text: '今天的晚霞', image: '晚霞照片 4032×3024', reactions: [{ emoji: '😍', count: 3 }] },
  ],
  help: [],
}
