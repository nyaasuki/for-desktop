import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import type { ForumTag } from '../../stoat'
import { cx } from '../../ui'

/* 论坛几个页面共用的小零件：小红灯、等宽小标、标签 */

/** 小红灯：和按键右上角那颗一样 */
export const Led = ({ tone = 'rose', className }: { tone?: 'rose' | 'mint' | 'amber'; className?: string }) =>
  <i className={cx('block size-1.5 shrink-0 rounded-full', tone === 'rose' ? 'bg-rose' : tone === 'mint' ? 'bg-mint' : 'bg-amber', className)} />

/** 等宽小标：和消息上的 BOT、置顶一个样子 */
export function Chip({ children, tone }: { children: ReactNode; tone?: 'rose' | 'mint' | 'blue' }) {
  return (
    <span className={cx('flex h-[18px] shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[10.5px] leading-none font-bold whitespace-nowrap',
      tone === 'rose' ? 'bg-rose-soft text-rose-deep' : tone === 'mint' ? 'bg-mint-soft text-mint' : tone === 'blue' ? 'bg-blue-soft text-blue' : 'bg-black/[0.05] text-sub')}>{children}</span>
  )
}

/** 帖子上的标签 */
export const TagChip = ({ t, squeeze }: { t: ForumTag; squeeze?: boolean }) => (
  <span className={cx('flex h-[18px] max-w-[112px] items-center gap-1 rounded-md bg-black/[0.05] px-1.5 text-[11px] leading-none font-semibold text-sub', squeeze ? 'min-w-[36px] shrink' : 'shrink-0')}>
    {t.emoji && <span className="shrink-0">{t.emoji}</span>}<span className="truncate">{t.name}</span>
  </span>
)

/** 可点的标签（筛选、发帖时选）：选中 = 樱粉浮起；lock = 只有管理员能加，自己点不了 */
export function TagKey({ t, on, lock, onClick }: { t: ForumTag; on?: boolean; lock?: boolean; onClick?: () => void }) {
  return (
    <button type="button" onClick={lock ? undefined : onClick} aria-pressed={on} aria-disabled={lock || undefined} title={lock ? '只有管理员能加这个标签' : undefined}
      className={cx('flex h-8 max-w-[190px] shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors',
        on ? 'pressed text-rose-deep' : 'bg-black/[0.04] text-sub hover:bg-black/[0.07]', lock && 'opacity-55 hover:bg-black/[0.04]')}>
      {t.emoji && <span className="leading-none">{t.emoji}</span>}<span className="truncate">{t.name}</span>{lock && <Lock size={11} className="shrink-0" />}
    </button>
  )
}
