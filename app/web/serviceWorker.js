/*
  旧网页端（for-web）给老用户的浏览器注册过 /serviceWorker.js（预缓存旧的 js、css）。
  换成新网页端以后，浏览器来检查这个 worker 有没有更新，拿到的就是这个文件：
  清掉旧缓存、注销自己，再把开着的页面刷新一次，之后就不再有 Service Worker 挡在中间。
  （以后做 PWA 用别的文件名，不要复用这个。）
*/
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k)
    await self.registration.unregister()
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url)
  })())
})
