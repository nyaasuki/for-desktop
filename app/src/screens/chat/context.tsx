import { createContext, useContext } from 'react'

/* 一个聊天窗口里，消息和输入框之间共享的操作：回复、编辑、往输入框塞文件 */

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
}

export const ChatContext = createContext<ChatCtx | null>(null)

export function useChat() {
  const c = useContext(ChatContext)
  if (!c) throw new Error('useChat 必须在 <Chat> 里用')
  return c
}
