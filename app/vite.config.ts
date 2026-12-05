import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import pkg from './package.json' with { type: 'json' }

// 默认服务器地址不写在仓库里：从 stoat.config.json（不进 git，见 stoat.config.example.json）或环境变量
// STOAT_DEFAULT_SERVER 读。都没有就是空的，登录页让用户自己填。配了但不对就构建失败，不悄悄打出一个没有默认地址的版本
function defaultServer(): string {
  let value: unknown = process.env.STOAT_DEFAULT_SERVER
  if (value === undefined) {
    const file = path.resolve(import.meta.dirname, 'stoat.config.json')
    let text: string
    try { text = fs.readFileSync(file, 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw new Error(`读不了 ${file}：${(e as Error).message}`)
    }
    const config: unknown = JSON.parse(text)
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`${file} 最外层要是一个对象 { … }`)
    value = (config as { defaultServer?: unknown }).defaultServer
    if (value !== undefined && value !== null && typeof value !== 'string') throw new Error('stoat.config.json 里的 defaultServer 要是字符串')
  }
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return ''
  // 只写主机名就当 HTTPS。桌面端只能连 HTTPS（内容安全策略），本机测试可以用 HTTP
  let u: URL
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw) } catch { throw new Error(`默认服务器 ${raw} 不是合法的地址`) }
  // 桌面端的内容安全策略（tauri.conf.json connect-src）只放行 http://localhost 和 ws://localhost，127.0.0.1、[::1] 会被拦
  const local = u.hostname === 'localhost'
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new Error(`默认服务器 ${raw} 要是 HTTPS（只有本机测试可以用 http://localhost）`)
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) throw new Error(`默认服务器 ${raw} 只写地址就行，不要带路径、查询参数或者用户名`)
  return u.origin
}

// Tauri 开发时连这个端口（见 src-tauri/tauri.conf.json 的 devUrl）
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  clearScreen: false,
  // src-tauri/target、installer/target 里是 Rust 编译产物，Windows 上编译时文件被锁，Vite 去监听会刷 EBUSY
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/installer/**'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __DEFAULT_SERVER__: JSON.stringify(defaultServer()) },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
})
