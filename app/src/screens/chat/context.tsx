import { createContext, useContext } from 'react'

/* 一个聊天窗口里，消息和输入框之间共享的操作：回复、编辑、往输入框塞文件、跳到某条消息 */

export type ChatCtx = {
  channelId: string
  serverId?: string
  replies: { id: string; mention: boolean }[]
  reply: (id: string) => void
  setReplies: (fn: (r: { id: string; mention: boolean }[]) => { id: string; mention: boolean }[]) => void
  editing: string | null
  setEditing: (id: string | null) => void
  addFiles: (files: File[]) => void
  bindAddFiles: (fn: (files: File[]) => void) => void
  focusComposer: () => void
  bindFocus: (fn: () => void) => void
  /** 滚到某条消息并闪一下（不在列表里就往前加载），找不到返回 false */
  jumpTo: (id: string) => Promise<boolean>
  bindJump: (fn: (id: string) => Promise<boolean>) => void
}

export const ChatContext = createContext<ChatCtx | null>(null)

export function useChat() {
  const c = useContext(ChatContext)
  if (!c) throw new Error('useChat 必须在 <Chat> 里用')
  return c
}
