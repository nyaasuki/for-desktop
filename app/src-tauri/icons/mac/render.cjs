// 重新生成 Mac 的应用图标和菜单栏图标：在 app/ 里跑 node src-tauri/icons/mac/render.cjs
// 要能 require('playwright')（自带 Chromium）和 python3 + Pillow（存 .icns）。
//   icon.svg          → ../icon.icns（1024 画布，苹果图标模板的圆角方形）
//   tray-template.svg → tray.png、tray-dot.png（菜单栏模板图，44×44，系统按深浅色上色）
const { chromium } = require('playwright')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const here = __dirname
;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  async function shot(svg, size, out, keepDot) {
    let s = fs.readFileSync(path.join(here, svg), 'utf8')
    if (!keepDot) s = s.replace(/<circle class="dot"[^>]*>/g, '')
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<html><body style="margin:0;background:transparent">${s.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`)
    await page.screenshot({ path: path.join(here, out), omitBackground: true })
  }
  await shot('icon.svg', 1024, 'icon-1024.png', true)
  await shot('tray-template.svg', 44, 'tray.png', false)
  await shot('tray-template.svg', 44, 'tray-dot.png', true)
  await browser.close()
  execFileSync('python3', ['-I', '-c',
    'import sys; from PIL import Image; Image.open(sys.argv[1]).save(sys.argv[2], sizes=[(16,16),(32,32),(64,64),(128,128),(256,256),(512,512),(1024,1024)])',
    path.join(here, 'icon-1024.png'), path.join(here, '..', 'icon.icns')])
  fs.unlinkSync(path.join(here, 'icon-1024.png'))
})()
