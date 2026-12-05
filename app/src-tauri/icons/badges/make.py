"""重新生成任务栏角标和托盘图标。

- badges/*.png：任务栏角标（Windows overlay icon，32x32，系统按 16x16 显示在任务栏图标右下角）。
  红底白字，外面一圈深色边，和白色猫头分得开。dot.png 是只有红点、没有数字的那种（小一圈，贴右下角），
  voice.png 是语音中的绿点。
- tray/*.png：托盘图标（32x32）。normal 是带淡黑阴影的白猫头，*-light 是系统浅色主题用的深色猫；unread / voice 像 Discord 那样在右下角挖掉一块放红点 / 绿点。
  原图 tray/source.png 是 tray/tray.svg 渲染出来的（`npx tauri icon` 生成的 128x128@2x.png）。
用法：python make.py（需要 Pillow 和 Windows 自带的 Segoe UI Bold 字体）
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

RED = (242, 48, 64, 255)
GREEN = (35, 165, 90, 255)
WHITE = (255, 255, 255, 255)
RING = (30, 31, 34, 255)
SIZE = 32
SS = 8  # 先画大再缩小，边缘更平滑
HERE = Path(__file__).parent
FONT = 'C:/Windows/Fonts/segoeuib.ttf'


def badge(text: str | None, color=RED) -> Image.Image:
    n = SIZE * SS
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((0, 0, n - 1, n - 1), fill=RING)
    ring = 2.5 * SS
    d.ellipse((ring, ring, n - 1 - ring, n - 1 - ring), fill=color)
    if text:
        size = 20 if len(text) == 1 else 16
        font = ImageFont.truetype(FONT, size * SS)
        box = d.textbbox((0, 0), text, font=font, anchor='lt')
        w, h = box[2] - box[0], box[3] - box[1]
        d.text(((n - w) / 2 - box[0], (n - h) / 2 - box[1]), text, font=font, fill=WHITE, anchor='lt')
    return im.resize((SIZE, SIZE), Image.LANCZOS)


for i in range(1, 10):
    badge(str(i)).save(HERE / f'{i}.png', optimize=True)
badge('9+').save(HERE / '10.png', optimize=True)
# 红点比数字角标小一圈，贴在右下角
for name, color in (('dot', RED), ('voice', GREEN)):
    dot = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    dot.alpha_composite(badge(None, color).resize((22, 22), Image.LANCZOS), (SIZE - 22, SIZE - 22))
    dot.save(HERE / f'{name}.png', optimize=True)

# 托盘：白猫头 + 一圈淡黑阴影（浅色托盘上也看得见）；有未读 / 在语音里时像 Discord 那样
# 在右下角挖掉一块放红点 / 绿点。原图是 tray/source.png（tray/tray.svg 渲染的 256px）
TRAY = HERE.parent / 'tray'
N = 256
src = Image.open(TRAY / 'source.png').convert('RGBA').resize((int(N * 0.9), int(N * 0.9)), Image.LANCZOS)
cat = Image.new('RGBA', (N, N), (0, 0, 0, 0))
cat.alpha_composite(src, ((N - src.size[0]) // 2, (N - src.size[1]) // 2))


def tray(dot=None, light=False) -> Image.Image:
    glyph = cat.copy()
    if light:
        # 浅色托盘：深色猫，不要阴影
        glyph = Image.new('RGBA', (N, N), (30, 31, 34, 255))
        glyph.putalpha(cat.getchannel('A'))
    r = N * 0.17  # 点的半径
    cx, cy = N - r - N * 0.02, r + N * 0.02  # 右上角，和 Discord 一样
    if dot:
        gap = N * 0.06
        hole = Image.new('L', (N, N), 255)
        ImageDraw.Draw(hole).ellipse((cx - r - gap, cy - r - gap, cx + r + gap, cy + r + gap), fill=0)
        glyph.putalpha(ImageChops.multiply(glyph.getchannel('A'), hole))
    out = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    if not light:
        a = glyph.getchannel('A').filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.GaussianBlur(6))
        out.putalpha(a.point(lambda v: v * 0.6))
    out.alpha_composite(glyph)
    if dot:
        ImageDraw.Draw(out).ellipse((cx - r, cy - r, cx + r, cy + r), fill=dot)
    return out.resize((SIZE, SIZE), Image.LANCZOS)


for suffix, light in (('', False), ('-light', True)):
    tray(None, light).save(TRAY / f'normal{suffix}.png', optimize=True)
    tray(RED, light).save(TRAY / f'unread{suffix}.png', optimize=True)
    tray(GREEN, light).save(TRAY / f'voice{suffix}.png', optimize=True)
