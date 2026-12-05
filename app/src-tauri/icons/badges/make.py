"""重新生成任务栏角标（Windows overlay icon，32x32，系统按 16x16 显示在任务栏图标右下角）。

红底白字，外面一圈白边，粉色图标上也看得清。dot.png 是只有红点、没有数字的那种（小一圈，贴右下角），voice.png 是语音中的绿点。
用法：python make.py（需要 Pillow 和 Windows 自带的 Segoe UI Bold 字体）
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

RED = (242, 48, 64, 255)
GREEN = (35, 165, 90, 255)
WHITE = (255, 255, 255, 255)
SIZE = 32
SS = 8  # 先画大再缩小，边缘更平滑
HERE = Path(__file__).parent
FONT = 'C:/Windows/Fonts/segoeuib.ttf'


def badge(text: str | None, color=RED) -> Image.Image:
    n = SIZE * SS
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((0, 0, n - 1, n - 1), fill=WHITE)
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
