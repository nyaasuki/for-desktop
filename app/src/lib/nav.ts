import { createContext, useContext } from 'react'

/* 界面深处（资料卡、好友列表）要跳转时用：由 Shell 提供 */

export type Nav = {
  /** 打开一个私信 / 群聊频道 */
  openDm: (channelId: string) => void
  /** 打开服务器里的频道，语音频道可以指定进语音画面 */
  openChannel: (serverId: string, channelId: string, view?: 'stage' | 'chat') => void
}

export const NavContext = createContext<Nav>({ openDm: () => {}, openChannel: () => {} })
export const useNav = () => useContext(NavContext)
