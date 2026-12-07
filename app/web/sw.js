/*
  网页端装成 App（PWA）用的 Service Worker。只做一件事：断网时打开页面，给一张离线提示页（offline.html），
  不缓存程序文件和接口（程序文件名带哈希，浏览器自己的缓存就够；聊天内容要实时的）。
  注意：/serviceWorker.js 是给旧网页端老用户自注销用的，和这个不是一回事，别合并。
  改了这个文件或者 offline.html 都要把 VERSION 加一（offline.html 是装的时候存下来的，不加一老用户拿到的还是旧的），
  旧缓存会在新版本启用时删掉。
*/
const VERSION = 2
const CACHE = `stoat-offline-v${VERSION}`
const OFFLINE = '/offline.html'

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // 别的缓存都删掉：旧版本的，还有旧网页端（for-web）留下的
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  // 只管打开页面（地址栏、刷新、从桌面图标启动）；其余请求一律不碰，照常走网络
  if (req.mode !== 'navigate' || req.method !== 'GET') return
  e.respondWith(fetch(req).catch(async () => (await caches.match(OFFLINE, { cacheName: CACHE })) ?? Response.error()))
})
