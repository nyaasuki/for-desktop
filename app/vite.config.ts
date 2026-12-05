import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import pkg from './package.json' with { type: 'json' }

// 默认服务器地址不写在仓库里：从 stoat.config.json（不进 git，见 stoat.config.example.json）或环境变量
// STOAT_DEFAULT_SERVER 读。都没有就是空的，登录页让用户自己填
function defaultServer(): string {
  if (process.env.STOAT_DEFAULT_SERVER !== undefined) return process.env.STOAT_DEFAULT_SERVER.trim()
  const file = path.resolve(import.meta.dirname, 'stoat.config.json')
  if (!fs.existsSync(file)) return ''
  const value = (JSON.parse(fs.readFileSync(file, 'utf8')) as { defaultServer?: unknown }).defaultServer
  if (value !== undefined && typeof value !== 'string') throw new Error('stoat.config.json 里的 defaultServer 要是字符串')
  return (value ?? '').trim()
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
