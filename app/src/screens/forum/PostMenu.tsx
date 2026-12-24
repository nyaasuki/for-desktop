import { useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Ellipsis, Link2, Lock, LockOpen, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { useClient } from '../../lib/client'
import { useSnapshot } from '../../lib/solid'
import { setOpenPost } from '../../lib/forum'
import { Key, cx } from '../../ui'
import { Confirm, Field, FormDialog, copyText, input } from '../server/dialogs'
import { menuItem, menuPopup } from '../server/NotifyMenu'
import { TagKey } from './parts'

/*
  帖子标题栏右边的「更多」：改标题和标签（发帖人、管理员）、置顶 / 关闭（能管理消息的人）、
  复制链接、删除帖子（发帖人、能管理消息的人）。服务器也按同样的规则拦。
*/

/** onPins：标题栏太窄、放不下「置顶消息」键时传进来，收进菜单第一项 */
export function PostMenu({ postId, size = 34, onPins }: { postId: string; size?: number; onPins?: () => void }) {
  const { client } = useClient()
  const c = client!
  const st = useSnapshot(() => {
    const ch = c.channels.get(postId)
    const p = ch?.post
    const mod = !!ch?.havePermission('ManageMessages')
    return { ok: !!p, mine: p?.author === c.user?.id, mod, pinned: !!p?.pinned, closed: !!p?.closed, forum: p?.forum ?? '', url: ch?.url ?? '' }
  }, [postId])
  const [edit, setEdit] = useState(false)
  const [del, setDel] = useState(false)
  if (!st.ok) return null
  const ch = () => c.channels.get(postId)
  return (
    <>
      <Menu.Root>
        <Menu.Trigger render={<Key label="更多" size={size}><Ellipsis size={18} /></Key>} />
        <Menu.Portal className="relative z-50">
          <Menu.Positioner className="z-50 outline-none" align="end" sideOffset={6}>
            <Menu.Popup className={menuPopup}>
              {onPins && <Menu.Item onClick={onPins} className={menuItem}><Pin size={15} />看置顶消息</Menu.Item>}
              {(st.mine || st.mod) && <Menu.Item onClick={() => setEdit(true)} className={menuItem}><Pencil size={15} />编辑标题和标签</Menu.Item>}
              {st.mod && <Menu.Item onClick={() => void ch()?.editPost({ pinned: !st.pinned }).catch(() => {})} className={menuItem}>{st.pinned ? <><PinOff size={15} />取消置顶</> : <><Pin size={15} />置顶帖子</>}</Menu.Item>}
              {st.mod && <Menu.Item onClick={() => void ch()?.editPost({ closed: !st.closed }).catch(() => {})} className={menuItem}>{st.closed ? <><LockOpen size={15} />重新打开</> : <><Lock size={15} />关闭帖子</>}</Menu.Item>}
              {st.url && <Menu.Item onClick={() => copyText(st.url)} className={menuItem}><Link2 size={15} />复制帖子链接</Menu.Item>}
              {(st.mine || st.mod) && <>
                <div className="mx-2 my-1 h-px bg-edge" />
                <Menu.Item onClick={() => setDel(true)} className={cx(menuItem, 'text-rose-deep data-highlighted:bg-rose data-highlighted:text-white')}><Trash2 size={15} />删除帖子</Menu.Item>
              </>}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {edit && <EditPost postId={postId} open={edit} setOpen={setEdit} />}
      <Confirm open={del} setOpen={setDel} title="删除这个帖子？" desc="帖子和里面所有的回复都会删掉，删了找不回来。" action="删除帖子"
        onConfirm={async () => { await ch()?.delete(); setOpenPost(st.forum, undefined) }} />
    </>
  )
}

/** 改标题和标签：规则和发帖时一样（标题 100 字、最多 5 个标签、只有管理员能加的标签上锁） */
function EditPost({ postId, open, setOpen }: { postId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const ch = c.channels.get(postId)
  const forum = ch?.postForum
  const all = forum?.forum?.tags ?? []
  const mod = !!ch?.havePermission('ManageMessages')
  const [title, setTitle] = useState(ch?.post?.title ?? '')
  const [tags, setTags] = useState<string[]>((ch?.post?.tags ?? []).filter((id) => all.some((t) => t.id === id)))
  const need = !!forum?.forum?.require_tag && all.length > 0
  return (
    <FormDialog open={open} setOpen={setOpen} title="编辑帖子" action="保存" width={480}
      disabled={!title.trim() || (need && !tags.length)}
      onSubmit={() => ch!.editPost({ title: title.trim(), tags })}>
      <Field label="标题" hint={<span className="font-mono">{title.length}/100</span>}>
        <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} className={input} autoFocus />
      </Field>
      {/* 不用 Field：label 包着按钮，点空白处会点到第一个标签 */}
      {all.length > 0 && (
        <div className="mb-3">
          <div className="mb-1.5 text-[13px] font-semibold text-sub">标签<span className="ml-1.5 font-normal text-faint">{need ? '至少选一个，最多 5 个' : '最多 5 个'}</span></div>
          <div className="flex flex-wrap gap-1.5">
            {all.map((t) => {
              const on = tags.includes(t.id)
              return <TagKey key={t.id} t={t} on={on} lock={!!t.moderated && !mod} onClick={() => setTags(on ? tags.filter((x) => x !== t.id) : tags.length >= 5 ? tags : [...tags, t.id])} />
            })}
          </div>
        </div>
      )}
    </FormDialog>
  )
}
