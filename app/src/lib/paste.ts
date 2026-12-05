/*
  从网页、聊天软件里复制带代码块的内容时，剪贴板的纯文字里没有 ``` 标记，
  贴进来代码块就丢了。这里把剪贴板里的 HTML 转回 Markdown：只在里面有 <pre> 时才用，
  其他情况照常贴纯文字。只读 DOM 的文字，不会把 HTML 本身放进页面。
*/

const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'HR'])

export function codeAwarePaste(html: string): string | null {
  if (!/<pre[\s>]/i.test(html)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out = walk(doc.body, 0)
    // 很多网页在代码块上面单独显示一行语言名（比如 powershell），已经写进 ``` 后面了，去掉
    .replace(/(^|\n)[ \t]*([\w+#-]+)[ \t]*\n+```([\w+#-]+)\n/g, (all, pre, label, lang) => (label.toLowerCase() === lang.toLowerCase() ? `${pre}\`\`\`${lang}\n` : all))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return out || null
}

function lang(pre: Element) {
  const el = pre.querySelector('code') ?? pre
  // GitHub 把语言写在外层 div 上：<div class="highlight highlight-source-powershell"><pre>
  const wrap = pre.parentElement?.className ?? ''
  const m = /(?:language|lang)-([\w+#-]+)/.exec(`${el.className} ${pre.className}`) ?? /highlight-source-([\w+#-]+)/.exec(wrap)
  return m?.[1] ?? el.getAttribute('data-language') ?? pre.getAttribute('data-language') ?? pre.parentElement?.getAttribute('data-language') ?? ''
}

/** 代码本身的文字。ChatGPT、Claude 这类页面的 <pre> 里还有语言名和「复制」按钮，只取 <code> 里的；<br> 当换行 */
function codeText(pre: Element) {
  const clone = (pre.querySelector('code') ?? pre).cloneNode(true) as Element
  clone.querySelectorAll('button').forEach((b) => b.remove())
  clone.querySelectorAll('br').forEach((b) => b.replaceWith('\n'))
  return (clone.textContent ?? '').replace(/\n$/, '')
}

function walk(node: Node, listDepth: number): string {
  let s = ''
  node.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) { s += (n.textContent ?? '').replace(/\s*\n\s*/g, ' '); return }
    if (!(n instanceof Element)) return
    const tag = n.tagName
    if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'BUTTON') return
    if (tag === 'PRE') { s += `\n\`\`\`${lang(n)}\n${codeText(n)}\n\`\`\`\n`; return }
    if (tag === 'BR') { s += '\n'; return }
    const inner = walk(n, tag === 'UL' || tag === 'OL' ? listDepth + 1 : listDepth)
    if (tag === 'CODE') { s += '`' + inner + '`'; return }
    if (tag === 'STRONG' || tag === 'B') { s += inner.trim() ? `**${inner}**` : inner; return }
    if (tag === 'EM' || tag === 'I') { s += inner.trim() ? `*${inner}*` : inner; return }
    if (tag === 'DEL' || tag === 'S') { s += `~~${inner}~~`; return }
    if (tag === 'A') { const href = n.getAttribute('href'); s += href && /^https?:/.test(href) && href !== inner ? `[${inner}](${href})` : inner; return }
    if (tag === 'LI') {
      const ordered = n.parentElement?.tagName === 'OL'
      const idx = ordered ? [...n.parentElement!.children].indexOf(n) + 1 : 0
      s += `\n${'  '.repeat(Math.max(0, listDepth - 1))}${ordered ? idx + '.' : '-'} ${inner.trim()}`
      return
    }
    if (/^H[1-3]$/.test(tag)) { s += `\n${'#'.repeat(+tag[1])} ${inner.trim()}\n`; return }
    if (tag === 'BLOCKQUOTE') { s += '\n' + inner.trim().split('\n').map((l) => '> ' + l).join('\n') + '\n'; return }
    s += BLOCK.has(tag) ? `\n${inner}\n` : inner
    if (tag === 'UL' || tag === 'OL') s += '\n'
  })
  return s
}
