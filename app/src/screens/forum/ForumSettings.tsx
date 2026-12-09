import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, LayoutGrid, List, Lock, Plus, X } from 'lucide-react'
import type { ForumSettings, ForumTag } from '../../stoat'
import { useClient } from '../../lib/client'
import { AUTO_HIDE, newTagId } from '../../lib/forum'
import { Block, Row, Seg, Switch } from '../../components/form'
import { Select } from '../../components/Select'
import { FormDialog } from '../server/dialogs'
import { cx } from '../../ui'

/*
  论坛设置（频道右上角的齿轮）：标签、发帖规则、默认表情、帖子里的慢速模式、默认布局和排序、多久没人回就收起、发帖须知。
  布局和排序只是默认值，每个人还能在列表上自己换。
*/

const REACTIONS = ['👍', '❤️', '🙋', '🎉', '👀', '✅', '⭐', '🔥']
const SLOW = [0, 5, 10, 30, 60, 300, 900, 3600]
const slowLabel = (s: number) => (s === 0 ? '不限制' : s < 60 ? `${s} 秒` : s < 3600 ? `${s / 60} 分钟` : `${s / 3600} 小时`)

export function ForumSettingsDialog({ forumId, open, setOpen }: { forumId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const { client } = useClient()
  const c = client!
  const [s, setS] = useState<ForumSettings>({})
  const [slow, setSlow] = useState(0)
  useEffect(() => {
    if (!open) return
    const f = c.channels.get(forumId)
    // 缓存里是 solid 的代理对象，structuredClone 拷不了：走一遍 JSON
    setS(JSON.parse(JSON.stringify(f?.forum ?? {})) as ForumSettings)
    setSlow(f?.slowmode ?? 0)
  }, [open, forumId, c])
  const tags = s.tags ?? []
  const setTags = (t: ForumTag[]) => setS({ ...s, tags: t })
  const badTag = tags.some((t) => !t.name.trim())
  const save = async () => {
    const f = c.channels.get(forumId)
    if (!f) return
    const clean: ForumSettings = {
      ...s,
      tags: tags.map((t) => ({ id: t.id, name: t.name.trim().slice(0, 20), ...(t.emoji?.trim() ? { emoji: t.emoji.trim() } : {}), ...(t.moderated ? { moderated: true } : {}) })),
      require_tag: !!s.require_tag && tags.length > 0,
      guidelines: s.guidelines?.trim() ? s.guidelines.trim().slice(0, 2000) : undefined,
    }
    await f.edit({ forum: clean, slowmode: slow })
    setOpen(false)
  }
  const move = (i: number, d: -1 | 1) => { const t = [...tags]; const j = i + d; if (j < 0 || j >= t.length) return; [t[i], t[j]] = [t[j], t[i]]; setTags(t) }

  return (
    <FormDialog open={open} setOpen={setOpen} title="论坛设置" action="保存" width={600} disabled={badTag} onSubmit={save}>
      {/* 标签名字、表情框里按回车只是打完字，不算点「保存」（表单默认回车就提交，会整个保存并关窗） */}
      <section className="@container mb-6" onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) e.preventDefault() }}>
        <div className="mb-2 flex items-center font-mono text-[11px] font-semibold tracking-wider text-faint"><span className="flex-1">帖子标签</span><span>{tags.length}/20</span></div>
        <div className="flex flex-col gap-1.5">
          {tags.map((t, i) => (
            // 窄（手机 + 界面大小放大）：不到 320 宽「谁能用」换成短字（所有人 / 管理员）；不到 260 宽名字框和删除键换到第二行
            <div key={t.id} className="raised flex min-h-12 min-w-0 items-center gap-2 rounded-[14px] pr-1.5 pl-2 @max-[259px]:flex-wrap @max-[259px]:gap-y-1 @max-[259px]:py-1.5">
              <span className="flex shrink-0 flex-col">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="往前挪" className="grid h-4 w-5 place-items-center text-faint hover:text-ink disabled:opacity-30"><ArrowUp size={12} /></button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === tags.length - 1} aria-label="往后挪" className="grid h-4 w-5 place-items-center text-faint hover:text-ink disabled:opacity-30"><ArrowDown size={12} /></button>
              </span>
              <input value={t.emoji ?? ''} onChange={(e) => setTags(tags.map((x, j) => (j === i ? { ...x, emoji: [...e.target.value].slice(-2).join('') } : x)))} aria-label="标签前面的表情" placeholder="🙂"
                className="lcd size-8 shrink-0 rounded-[10px] text-center text-[15px] leading-none outline-none placeholder:opacity-40" />
              <input value={t.name} onChange={(e) => setTags(tags.map((x, j) => (j === i ? { ...x, name: e.target.value.slice(0, 20) } : x)))} aria-label="标签名字" placeholder="标签名字"
                className={cx('h-8 min-w-0 flex-1 rounded-[9px] bg-transparent px-1.5 text-[13.5px] font-semibold outline-none focus:bg-field @max-[259px]:order-last @max-[259px]:basis-[calc(100%-36px)]', !t.name.trim() && 'shadow-[0_0_0_1.5px_var(--color-rose)]')} />
              <button type="button" onClick={() => setTags(tags.map((x, j) => (j === i ? { ...x, moderated: !x.moderated } : x)))} aria-pressed={!!t.moderated}
                aria-label={t.moderated ? '只有管理员能加' : '大家都能用'}
                className={cx('flex h-7 shrink-0 items-center gap-1 rounded-md px-2 font-mono text-[10.5px] font-bold whitespace-nowrap @max-[259px]:ml-auto', t.moderated ? 'bg-blue-soft text-blue' : 'text-faint hover:bg-black/[0.05]')}>
                {t.moderated && <Lock size={10} />}
                <span className="@max-[319px]:hidden">{t.moderated ? '只有管理员能加' : '大家都能用'}</span>
                <span className="hidden @max-[319px]:inline" aria-hidden>{t.moderated ? '管理员' : '所有人'}</span>
              </button>
              <button type="button" onClick={() => setTags(tags.filter((_, j) => j !== i))} aria-label={'删掉标签 ' + t.name} className="grid size-7 shrink-0 place-items-center @max-[259px]:order-last rounded-[9px] text-faint hover:bg-black/[0.05] hover:text-ink"><X size={14} /></button>
            </div>
          ))}
        </div>
        {tags.length < 20 && (
          <button type="button" onClick={() => setTags([...tags, { id: newTagId(tags.map((x) => x.id)), name: '' }])} className="well mt-2.5 flex h-9 w-fit items-center gap-1 rounded-[11px] px-3.5 text-[13px] font-semibold text-sub hover:text-ink"><Plus size={14} />加标签</button>
        )}
      </section>
      <Block title="发帖">
        <Row title="发帖必须选标签" desc={tags.length ? '没选标签的帖子发不出去' : '先加几个标签才能打开'}><Switch label="发帖必须选标签" on={!!s.require_tag && tags.length > 0} disabled={!tags.length} set={(v) => setS({ ...s, require_tag: v })} /></Row>
        <Row title="帖子默认表情" desc="每个新帖下面都带着，点一下就能附和">
          <div className="flex flex-wrap gap-1">
            <button type="button" onClick={() => setS({ ...s, default_reaction: undefined })} aria-pressed={!s.default_reaction} className={cx('h-8 rounded-[10px] px-2.5 text-[12.5px] font-semibold', !s.default_reaction ? 'pressed text-rose-deep' : 'bg-black/[0.04] text-sub hover:bg-black/[0.07]')}>不带</button>
            {REACTIONS.map((e) => (
              <button type="button" key={e} onClick={() => setS({ ...s, default_reaction: e })} aria-pressed={s.default_reaction === e} aria-label={'默认表情 ' + e}
                className={cx('grid size-8 place-items-center rounded-[10px] text-[16px] leading-none', s.default_reaction === e ? 'pressed' : 'bg-black/[0.04] hover:bg-black/[0.07]')}>{e}</button>
            ))}
          </div>
        </Row>
        <Row title="帖子里的慢速模式" desc="新帖默认用这个，单个帖子还能另外改">
          <Select label="帖子里的慢速模式" value={String(slow)} onChange={(v) => setSlow(Number(v))} className="w-[120px]" options={SLOW.map((x) => ({ value: String(x), label: slowLabel(x) }))} />
        </Row>
      </Block>
      <Block title="列表">
        <Row title="默认布局" desc="图多的论坛用画廊，每个人还能自己换"><Seg id="forum-layout" value={s.gallery ? 'grid' : 'list'} set={(v) => setS({ ...s, gallery: v === 'grid' })} options={[{ v: 'list', label: <><List size={14} />列表</> }, { v: 'grid', label: <><LayoutGrid size={14} />画廊</> }]} /></Row>
        <Row title="默认排序" desc="每个人还能自己换"><Seg id="forum-sort" value={s.sort_by_created ? 'created' : 'activity'} set={(v) => setS({ ...s, sort_by_created: v === 'created' })} options={[{ v: 'activity', label: '最新回复' }, { v: 'created', label: '最新发帖' }]} /></Row>
        <Row title="多久没人回就收起" desc="收起的帖子还在，有人回复会自动回来">
          <Seg id="forum-hide" value={s.auto_hide ?? 0} set={(v) => setS({ ...s, auto_hide: v || undefined })} options={[...AUTO_HIDE.map((x) => ({ v: x.v, label: x.label })), { v: 0, label: '不收' }]} />
        </Row>
      </Block>
      <section>
        <div className="mb-2 font-mono text-[11px] font-semibold tracking-wider text-faint">发帖须知</div>
        <textarea value={s.guidelines ?? ''} onChange={(e) => setS({ ...s, guidelines: e.target.value.slice(0, 2000) })} placeholder="比如：标题写清楚遇到了什么；Bug 请带上版本号和截图"
          className="well block min-h-[72px] w-full resize-y rounded-[12px] px-3 py-2.5 text-[13.5px] leading-relaxed text-text outline-none placeholder:text-faint focus:shadow-[0_0_0_2px_var(--color-rose-line)]" />
        <div className="mt-1.5 font-mono text-[10.5px] text-faint">发新帖时显示在最上面</div>
      </section>
    </FormDialog>
  )
}
