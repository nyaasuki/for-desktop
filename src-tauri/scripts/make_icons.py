"""Generate placeholder app icons and taskbar badge overlays.

Replace icons/ with your own brand assets for a release (the upstream Stoat
artwork is not in this repository). Badges are 32x32 PNGs: 1..9, 10 = "9+",
and "dot" for unread without a count.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent.parent / "icons"

def font(size):
    for name in ["DejaVuSans-Bold.ttf", "arialbd.ttf", "Arial Bold.ttf"]:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default()

def app_icon(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size // 5, fill=(25, 25, 25, 255))
    f = font(int(size * 0.62))
    d.text((size / 2, size / 2), "S", font=f, fill=(255, 255, 255, 255), anchor="mm")
    return img

big = app_icon(1024)
for name, size in [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)]:
    big.resize((size, size), Image.LANCZOS).save(root / name)
big.save(root / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

def badge(text):
    s = 128  # draw large, then scale down for smooth edges
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([4, 4, s - 5, s - 5], fill=(237, 66, 69, 255))
    if text:
        f = font(80 if len(text) == 1 else 60)
        d.text((s / 2, s / 2 + 2), text, font=f, fill=(255, 255, 255, 255), anchor="mm")
    return img.resize((32, 32), Image.LANCZOS)

for n in range(1, 10):
    badge(str(n)).save(root / "badges" / f"{n}.png")
badge("9+").save(root / "badges" / "10.png")
badge("").save(root / "badges" / "dot.png")
