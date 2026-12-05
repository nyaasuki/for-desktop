/*
  代码块语法高亮：不引第三方库，按语言挑一组正则从左到右扫一遍，够看就行（不做完整语法分析）。
  支持：JS/TS、Rust、Go、C/C++/C#/Java/Kotlin/Swift/Dart/PHP、Python、Ruby、Shell、Lua、SQL、JSON、YAML/TOML/INI、HTML/XML、CSS。
  不认识的语言、太长的代码（> 20000 字）原样显示。
*/

export type Tok = { k: TokKind | ''; v: string }
export type TokKind = 'kw' | 'str' | 'com' | 'num' | 'fn' | 'type' | 'tag' | 'attr' | 'lit' | 'var'

type Lang = { rules: [TokKind | '', RegExp][]; kw?: Set<string>; lit?: Set<string>; ci?: boolean }

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

const C_KW = words(`
  break case catch class const continue default delete do else enum export extends finally for function if import in instanceof
  let new return super switch this throw try typeof var void while with yield async await of static get set as from interface type
  implements private protected public readonly abstract declare namespace module keyof infer satisfies is
  fn impl struct trait pub mut use mod crate self Self where loop match move ref unsafe dyn extern
  func package go defer chan map range select fallthrough goto
  int long short char float double unsigned signed sizeof typedef union auto register volatile inline template typename using
  virtual override operator friend explicit constexpr nullptr namespace
  final finally throws native synchronized transient instanceof package
  val var fun when object companion data sealed open internal lateinit init
  guard let func struct protocol extension
  echo function foreach endif elseif
`)
const LITS = words('true false null undefined nil None True False NaN Infinity')
const PY_KW = words(`and as assert async await break class continue def del elif else except finally for from global if import in is
  lambda nonlocal not or pass raise return try while with yield match case print self`)
const RB_KW = words('alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require attr_accessor puts')
const SH_KW = words('if then else elif fi for while until do done case esac in function return local export set unset echo cd exit source sudo')
const LUA_KW = words('and break do else elseif end for function goto if in local not or repeat return then until while')
const SQL_KW = words(`select from where and or not insert into values update set delete create table drop alter add column index primary key
  foreign references join left right inner outer full on as group by order having limit offset distinct union all is null like in between
  case when then else end exists default unique view begin commit rollback transaction asc desc count sum avg min max`)

const STR_DQ = /"(?:[^"\\\n]|\\.)*"?/
const STR_SQ = /'(?:[^'\\\n]|\\.)*'?/
const STR_BT = /`(?:[^`\\]|\\.)*`?/
const NUM = /\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:[a-zA-Z]\w*)?\b/
const IDENT = /[A-Za-z_$][\w$]*/

const cLike: Lang = {
  kw: C_KW, lit: LITS,
  rules: [['com', /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/], ['str', STR_DQ], ['str', STR_SQ], ['str', STR_BT], ['attr', /#\[[^\]\n]*\]|@\w+/], ['num', NUM], ['fn', /[A-Za-z_$][\w$]*!?(?=\s*\()/], ['fn', /[a-z_]\w*!(?=\s*[([{])/], ['type', /\b[A-Z][\w$]*/], ['', IDENT]],
}
const hashLang = (kw: Set<string>): Lang => ({
  kw, lit: LITS,
  rules: [['com', /#[^\n]*/], ['str', /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/], ['str', STR_DQ], ['str', STR_SQ], ['var', /\$\{[^}\n]*\}|\$\w+/], ['attr', /@\w+/], ['num', NUM], ['fn', /[A-Za-z_]\w*(?=\s*\()/], ['type', /\b[A-Z]\w*/], ['', IDENT]],
})
const LANGS: Record<string, Lang> = {
  c: cLike,
  python: hashLang(PY_KW), ruby: hashLang(RB_KW), shell: hashLang(SH_KW),
  lua: { kw: LUA_KW, lit: LITS, rules: [['com', /--\[\[[\s\S]*?(?:\]\]|$)|--[^\n]*/], ['str', /\[\[[\s\S]*?(?:\]\]|$)/], ['str', STR_DQ], ['str', STR_SQ], ['num', NUM], ['fn', /[A-Za-z_]\w*(?=\s*\()/], ['', IDENT]] },
  sql: { kw: SQL_KW, lit: words('true false null'), ci: true, rules: [['com', /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/], ['str', STR_SQ], ['str', STR_DQ], ['num', NUM], ['fn', /[A-Za-z_]\w*(?=\s*\()/], ['', IDENT]] },
  json: { lit: words('true false null'), rules: [['attr', /"(?:[^"\\\n]|\\.)*"(?=\s*:)/], ['str', STR_DQ], ['num', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['', IDENT]] },
  yaml: { lit: words('true false null yes no on off ~'), rules: [['com', /#[^\n]*/], ['attr', /^[ \t-]*[\w.\-"' ]+?(?=\s*[:=])|^\s*\[[^\]\n]+\]/m], ['str', STR_DQ], ['str', STR_SQ], ['num', NUM], ['', IDENT]] },
  html: { rules: [['com', /<!--[\s\S]*?(?:-->|$)/], ['tag', /<\/?[A-Za-z][\w:-]*|\/?>/], ['attr', /\b[\w:-]+(?==)/], ['str', STR_DQ], ['str', STR_SQ]] },
  css: { lit: words('important inherit initial unset none auto'), rules: [['com', /\/\*[\s\S]*?(?:\*\/|$)/], ['str', STR_DQ], ['str', STR_SQ], ['attr', /[\w-]+(?=\s*:[^;{}\n]*[;}\n])/], ['num', /#[\da-fA-F]{3,8}\b|-?\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b/], ['tag', /[.#]?[A-Za-z_][\w-]*(?=[^;{}]*\{)|@[\w-]+/], ['', IDENT]] },
}
const ALIAS: Record<string, string> = {
  js: 'c', jsx: 'c', javascript: 'c', ts: 'c', tsx: 'c', typescript: 'c', mjs: 'c', cjs: 'c',
  rs: 'c', rust: 'c', go: 'c', golang: 'c', c: 'c', h: 'c', cpp: 'c', 'c++': 'c', cc: 'c', hpp: 'c', cs: 'c', csharp: 'c',
  java: 'c', kt: 'c', kotlin: 'c', swift: 'c', dart: 'c', php: 'c', scala: 'c', zig: 'c',
  py: 'python', python: 'python', rb: 'ruby', ruby: 'ruby',
  sh: 'shell', bash: 'shell', zsh: 'shell', shell: 'shell', ps1: 'shell', powershell: 'shell', bat: 'shell', cmd: 'shell', dockerfile: 'shell', makefile: 'shell',
  lua: 'lua', sql: 'sql', mysql: 'sql', postgres: 'sql', postgresql: 'sql', sqlite: 'sql',
  json: 'json', jsonc: 'c', json5: 'c',
  yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml', env: 'yaml',
  html: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html', xaml: 'html',
  css: 'css', scss: 'css', less: 'css',
}

const compiled = new Map<string, RegExp>()
function scanner(name: string, lang: Lang) {
  let re = compiled.get(name)
  if (!re) {
    re = new RegExp(lang.rules.map(([, r]) => `(${r.source})`).join('|'), 'g' + (lang.rules.some(([, r]) => r.multiline) ? 'm' : ''))
    compiled.set(name, re)
  }
  re.lastIndex = 0
  return re
}

/** 认识这个语言吗（给代码块标题用） */
/** 别名查表只看自己的属性：`constructor`、`__proto__` 这种语言名不能查到 Object 原型上去 */
const aliasOf = (lang: string): string | undefined => {
  const key = lang.toLowerCase()
  return Object.hasOwn(ALIAS, key) ? ALIAS[key] : undefined
}

export function knownLang(lang: string) { return !!aliasOf(lang) }

export function highlight(code: string, lang: string): Tok[] | null {
  const name = aliasOf(lang)
  if (!name || code.length > 20000) return null
  const L = LANGS[name]
  const re = scanner(name, L)
  const out: Tok[] = []
  let last = 0
  const push = (k: Tok['k'], v: string) => {
    if (!v) return
    const p = out[out.length - 1]
    if (p && p.k === k) p.v += v; else out.push({ k, v })
  }
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (!m[0]) { re.lastIndex++; continue }
    push('', code.slice(last, m.index))
    let kind: Tok['k'] = ''
    for (let i = 0; i < L.rules.length; i++) if (m[i + 1] !== undefined) { kind = L.rules[i][0]; break }
    const w = m[0]
    if (kind === '' || kind === 'type' || kind === 'fn') {
      const key = L.ci ? w.toLowerCase() : w
      if (L.kw?.has(key)) kind = 'kw'
      else if (L.lit?.has(key)) kind = 'lit'
    }
    push(kind, w)
    last = m.index + w.length
  }
  push('', code.slice(last))
  return out
}

/** 每种记号的颜色（浅色背景） */
export const TOK_CLASS: Record<TokKind, string> = {
  kw: 'text-[#c2416a] font-semibold',
  str: 'text-[#3f8a5f]',
  com: 'text-[#9a948e] italic',
  num: 'text-[#b5651d]',
  fn: 'text-[#2f6fd6]',
  type: 'text-[#7a4fbf]',
  tag: 'text-[#c2416a]',
  attr: 'text-[#b5651d]',
  lit: 'text-[#b5651d] font-semibold',
  var: 'text-[#7a4fbf]',
}
