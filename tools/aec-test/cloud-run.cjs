const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs')
const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(fs.readFileSync(__dirname + '/page.html')) }).listen(8765)
;(async () => {
  const cases = JSON.parse(process.argv[2])
  for (const [play, ec, sink] of cases) {
    const b = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--mute-audio'], args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', ...(process.env.EXTRA ? process.env.EXTRA.split(' ') : [])] })
    const p = await b.newPage(); p.on('console', (m) => m.type() === 'error' && console.log('ERR', m.text())); p.on('pageerror', (e) => console.log('PAGEERR', e.message))
    await p.goto('http://localhost:8765/')
    try { console.log(JSON.stringify(await p.evaluate(([a, c, s]) => run(a, c, s), [play, ec, sink]))) } catch (e) { console.log(play, ec, 'FAIL', e.message.split('\n')[0]) }
    await b.close()
  }
  srv.close()
})()
