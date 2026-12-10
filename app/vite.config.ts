import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import pkg from './package.json' with { type: 'json' }

// 默认服务器地址不写在仓库里：从 stoat.config.json（不进 git，见 stoat.config.example.json）或环境变量
// STOAT_DEFAULT_SERVER 读。都没有就是空的，登录页让用户自己填。配了但不对就构建失败，不悄悄打出一个没有默认地址的版本。
// 国内中转入口 relayServer（STOAT_RELAY_SERVER）同样读法：没配就没有中转，配了只对默认服务器生效（lib/relay.ts）
function configUrl(key: 'defaultServer' | 'relayServer', envName: string): string {
  let value: unknown = process.env[envName]
  if (value === undefined) {
    const file = path.resolve(import.meta.dirname, 'stoat.config.json')
    let text: string
    try { text = fs.readFileSync(file, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw new Error(`读不了 ${file}：${(e as Error).message}`)
    }
    const config: unknown = JSON.parse(text)
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`${file} 最外层要是一个对象 { … }`)
    value = (config as Record<string, unknown>)[key]
    if (value !== undefined && value !== null && typeof value !== 'string') throw new Error(`stoat.config.json 里的 ${key} 要是字符串`)
  }
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return ''
  // 只写主机名就当 HTTPS。桌面端只能连 HTTPS（内容安全策略），本机测试可以用 HTTP
  let u: URL
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw) } catch { throw new Error(`${key} ${raw} 不是合法的地址`) }
  // 桌面端的内容安全策略（tauri.conf.json connect-src）只放行 http://localhost 和 ws://localhost，127.0.0.1、[::1] 会被拦
  const local = u.hostname === 'localhost'
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new Error(`${key} ${raw} 要是 HTTPS（只有本机测试可以用 http://localhost）`)
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) throw new Error(`${key} ${raw} 只写地址就行，不要带路径、查询参数或者用户名`)
  return u.origin
}
const defaultServer = () => configUrl('defaultServer', 'STOAT_DEFAULT_SERVER')
function relayServer(): string {
  const relay = configUrl('relayServer', 'STOAT_RELAY_SERVER')
  if (relay && !defaultServer()) throw new Error('配了 relayServer 就要同时配 defaultServer：中转只给默认服务器用')
  if (relay && relay === defaultServer()) throw new Error('relayServer 不能和 defaultServer 一样')
  return relay
}

/*
  网页端（--mode web，npm run build:web）：同一套代码打成网站，放在服务器域名下直接打开。
  - 地址是 /server/…/channel/… 这种多层路径，资源要用绝对路径（base 为 /），桌面版是相对路径 ./
  - web/ 里的图标等静态文件只进网页端；index.html 里的空图标换成真的，加上装成 App（PWA）要的清单和 iPhone 主屏幕的几个标签
  - 不用默认服务器：网页端连的就是页面所在的域名（lib/session.ts）
  开发时 STOAT_DEV_API=http://localhost:14702 npx vite：把 /api 转给那个服务器（假服务器或者真的），页面当成同一个域名
*/
const webHead = `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <meta name="theme-color" content="#e6e4e0" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#181716" media="(prefers-color-scheme: dark)" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="Stoat" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />`

// Tauri 开发时连这个端口（见 src-tauri/tauri.conf.json 的 devUrl）
export default defineConfig(({ mode, command }) => {
  const web = mode === 'web'
  const devApi = process.env.STOAT_DEV_API?.trim()
  return {
    base: web ? '/' : './',
    publicDir: web || command === 'serve' ? 'web' : false,
    plugins: [react(), tailwindcss(), {
      name: 'stoat-web-head',
      transformIndexHtml: (html: string) => (web ? html.replace('<link rel="icon" href="data:," />', webHead) : html),
    }],
    resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
    clearScreen: false,
    // src-tauri/target、installer/target 里是 Rust 编译产物，Windows 上编译时文件被锁，Vite 去监听会刷 EBUSY
    server: {
      port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/installer/**'] },
      proxy: devApi ? { '/api': { target: devApi, changeOrigin: true } } : undefined,
    },
    envPrefix: ['VITE_', 'TAURI_ENV_'],
    define: { __APP_VERSION__: JSON.stringify(pkg.version), __DEFAULT_SERVER__: JSON.stringify(web ? '' : defaultServer()), __RELAY_SERVER__: JSON.stringify(web ? '' : relayServer()) },
    build: { target: 'es2022', chunkSizeWarningLimit: 2000, outDir: web ? 'dist-web' : 'dist' },
  }
})
