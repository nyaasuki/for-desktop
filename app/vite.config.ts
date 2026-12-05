import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import pkg from './package.json' with { type: 'json' }

// Tauri 开发时连这个端口（见 src-tauri/tauri.conf.json 的 devUrl）
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  clearScreen: false,
  // src-tauri/target、installer/target 里是 Rust 编译产物，Windows 上编译时文件被锁，Vite 去监听会刷 EBUSY
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/installer/**'] } },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
})
