"""生成应用图标：build/icon.png / build/tray.png / build/icon.ico"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "build")
os.makedirs(OUT, exist_ok=True)

S = 1024


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, top, bottom):
    img = Image.new("RGB", (1, size))
    px = img.load()
    for y in range(size):
        px[0, y] = lerp(top, bottom, y / max(1, size - 1))
    return img.resize((size, size), Image.LANCZOS)


def rounded_mask(size, radius, inset):
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([inset, inset, size - inset, size - inset], radius=radius, fill=255)
    return mask


def build_master():
    bg = gradient(S, (91, 124, 250), (139, 92, 246))
    mask = rounded_mask(S, 230, 26)
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    canvas.paste(bg, (0, 0), mask)

    d = ImageDraw.Draw(canvas)
    white = (255, 255, 255, 255)

    # 日历外框
    d.rounded_rectangle([236, 300, 788, 856], radius=96, outline=white, width=46)
    # 顶部挂环
    d.rounded_rectangle([352, 208, 420, 360], radius=34, fill=white)
    d.rounded_rectangle([604, 208, 672, 360], radius=34, fill=white)
    # 表头分割线
    d.line([(262, 478), (762, 478)], fill=white, width=40)
    # 对勾
    d.line([(378, 646), (486, 754), (676, 542)], fill=white, width=56, joint="curve")
    d.ellipse([356, 624, 400, 668], fill=white)
    d.ellipse([654, 520, 698, 564], fill=white)
    return canvas


master = build_master()
master.save(os.path.join(OUT, "icon.png"))

tray = master.resize((128, 128), Image.LANCZOS)
tray.save(os.path.join(OUT, "tray.png"))

master.save(os.path.join(OUT, "icon.ico"), sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])

print("icons written to", OUT)
