#!/usr/bin/env python3
"""Paints the default life-area covers. Original artwork, so no licence to track."""
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

SIZE = 640
OUT = Path(__file__).resolve().parent.parent / "assets" / "covers"


def rgb(value):
    return tuple(int(value[i:i + 2], 16) for i in (1, 3, 5))


def gradient(top, bottom):
    strip = Image.new("RGB", (1, SIZE))
    a, b = rgb(top), rgb(bottom)
    for y in range(SIZE):
        t = y / (SIZE - 1)
        strip.putpixel((0, y), tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)))
    return strip.resize((SIZE, SIZE)).convert("RGBA")


def layer(image, paint, blur=0):
    over = Image.new("RGBA", image.size, (0, 0, 0, 0))
    paint(ImageDraw.Draw(over))
    if blur:
        over = over.filter(ImageFilter.GaussianBlur(blur))
    image.alpha_composite(over)


def glow(image, x, y, r, colour, alpha=230):
    layer(image, lambda d: d.ellipse([x - r * 1.7, y - r * 1.7, x + r * 1.7, y + r * 1.7], fill=rgb(colour) + (90,)), r * 0.7)
    layer(image, lambda d: d.ellipse([x - r, y - r, x + r, y + r], fill=rgb(colour) + (alpha,)), 1)


def ridge(image, base, height, colour, seed, jagged=False, alpha=255):
    rng = random.Random(seed)
    phase = rng.random() * 6
    points = [(0, SIZE)]
    step = 70 if jagged else 8
    for x in range(0, SIZE + step, step):
        wave = math.sin(x / 115 + phase) * 0.6 + math.sin(x / 47 + phase * 2) * 0.25
        points.append((x, base - height * (rng.random() if jagged else wave)))
    points.append((SIZE, SIZE))
    layer(image, lambda d: d.polygon(points, fill=rgb(colour) + (alpha,)))


def stars(image, count, seed, limit=SIZE):
    rng = random.Random(seed)
    def paint(d):
        for _ in range(count):
            x, y, r = rng.random() * SIZE, rng.random() * limit, rng.choice([1, 1, 2, 3])
            d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 244, 220, rng.randint(90, 220)))
    layer(image, paint)


def research():
    image = gradient("#0E1A3A", "#2F5D73")
    stars(image, 150, 1, 460)
    for index, (w, h, turn) in enumerate([(520, 170, -24), (400, 150, 34), (290, 110, -62)]):
        ring = Image.new("RGBA", image.size, (0, 0, 0, 0))
        ImageDraw.Draw(ring).ellipse([320 - w / 2, 270 - h / 2, 320 + w / 2, 270 + h / 2], outline=(167, 215, 220, 200 - index * 40), width=3)
        image.alpha_composite(ring.rotate(turn, center=(320, 270), resample=Image.BICUBIC))
    glow(image, 320, 270, 46, "#F2C879")
    glow(image, 118, 214, 13, "#8FD0C8")
    glow(image, 486, 350, 18, "#E58E73")
    ridge(image, 560, 60, "#11263A", 4)
    return image


def career():
    image = gradient("#31224A", "#E58F5C")
    glow(image, 430, 300, 74, "#FFD79A")
    rng = random.Random(7)
    for depth, (colour, top) in enumerate([("#6B3F5E", 330), ("#44294A", 390), ("#211730", 470)]):
        def paint(d, colour=colour, top=top, depth=depth):
            x = -20
            while x < SIZE:
                width = rng.randint(46, 96)
                y = top - rng.randint(0, 130)
                d.rectangle([x, y, x + width, SIZE], fill=rgb(colour) + (255,))
                if depth:
                    for wy in range(y + 16, y + 150, 24):
                        for wx in range(x + 10, x + width - 10, 18):
                            if rng.random() < 0.28:
                                d.rectangle([wx, wy, wx + 6, wy + 10], fill=(255, 205, 130, 220))
                x += width + rng.randint(4, 14)
        layer(image, paint)
    return image


def health():
    image = gradient("#BFE3C8", "#3E8C78")
    glow(image, 180, 170, 66, "#FFF2C4")
    ridge(image, 400, 80, "#6FAE86", 2)
    ridge(image, 470, 66, "#3F7F65", 9)
    ridge(image, 560, 50, "#1F5446", 5)
    rng = random.Random(3)
    for _ in range(26):
        leaf = Image.new("RGBA", (90, 40), (0, 0, 0, 0))
        ImageDraw.Draw(leaf).ellipse([2, 6, 88, 34], fill=rgb(rng.choice(["#CFE8A9", "#8FCB8B", "#EAF4C2"])) + (rng.randint(150, 235),))
        ImageDraw.Draw(leaf).line([8, 20, 82, 20], fill=(40, 90, 66, 150), width=2)
        turned = leaf.rotate(rng.randint(0, 180), expand=True, resample=Image.BICUBIC)
        image.alpha_composite(turned, (rng.randint(360, 560), rng.randint(0, 250)))
    return image


def personal():
    image = gradient("#F6C28B", "#C45D6A")
    glow(image, 320, 320, 110, "#FFE9B8")
    ridge(image, 400, 70, "#B0586B", 12)
    ridge(image, 455, 55, "#7E3F62", 6)
    layer(image, lambda d: d.rectangle([0, 470, SIZE, SIZE], fill=rgb("#4C2D55") + (255,)))
    rng = random.Random(5)
    def water(d):
        for y in range(486, SIZE, 13):
            span = 120 * (1 - (y - 486) / 200) + rng.randint(-20, 24)
            d.line([320 - span, y, 320 + span, y], fill=(255, 214, 160, 170), width=4)
    layer(image, water)
    return image


def music():
    image = gradient("#2A0F3D", "#8B2F6B")
    glow(image, 500, 130, 58, "#F4A261")
    for index, colour in enumerate(["#F4A261", "#F28482", "#C77DFF", "#7BDFF2", "#FFD166"]):
        points = [(x, 250 + index * 62 + math.sin(x / (58 + index * 9) + index * 1.3) * (70 - index * 7)) for x in range(-10, SIZE + 10, 6)]
        layer(image, lambda d: d.line(points, fill=rgb(colour) + (90,), width=22, joint="curve"), 9)
        layer(image, lambda d: d.line(points, fill=rgb(colour) + (235,), width=6, joint="curve"))
    return image


def fitness():
    image = gradient("#FF8A4C", "#8E2140")
    for index, (r, start, end, colour) in enumerate([(250, 180, 420, "#FFE3A3"), (192, 130, 350, "#FFFFFF"), (134, 210, 470, "#FFB26B")]):
        box = [330 - r, 330 - r, 330 + r, 330 + r]
        layer(image, lambda d: d.arc(box, 0, 360, fill=(255, 255, 255, 38), width=36))
        layer(image, lambda d: d.arc(box, start, end, fill=rgb(colour) + (240,), width=36))
    glow(image, 330, 330, 48, "#FFF1CF")
    return image


def finance():
    image = gradient("#0F3D3A", "#1C1B2E")
    stars(image, 40, 11, 250)
    heights = [120, 170, 150, 240, 290, 360]
    for index, height in enumerate(heights):
        x = 56 + index * 92
        layer(image, lambda d: d.rounded_rectangle([x, 560 - height, x + 62, 600], 14, fill=rgb("#2F8F78") + (150 + index * 18,)))
    points = [(87 + i * 92, 520 - h) for i, h in enumerate(heights)]
    layer(image, lambda d: d.line(points, fill=(246, 204, 112, 130), width=20, joint="curve"), 10)
    layer(image, lambda d: d.line(points, fill=(246, 204, 112, 255), width=8, joint="curve"))
    for x, y in points:
        glow(image, x, y, 11, "#FFE2A0")
    return image


def generic(seed, top, bottom, far, near, sun):
    image = gradient(top, bottom)
    stars(image, 50, seed, 260)
    glow(image, 150 + seed * 90 % 340, 190, 58, sun)
    ridge(image, 420, 190, far, seed, jagged=True)
    ridge(image, 500, 150, near, seed + 20, jagged=True)
    ridge(image, 590, 50, "#141A24", seed + 40)
    return image


COVERS = {
    "research": research, "career": career, "health": health, "personal": personal,
    "music": music, "fitness": fitness, "finance": finance,
    "dusk": lambda: generic(21, "#1D2B53", "#C06C84", "#5C4D7D", "#2E2A4F", "#FFD3B6"),
    "coast": lambda: generic(33, "#8EC5D6", "#F3D9A4", "#5B8E9F", "#2F5D6B", "#FFF3D0"),
    "forest": lambda: generic(52, "#22333B", "#8A9A5B", "#4A6B55", "#2D4739", "#E9EDC9"),
}

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, paint in COVERS.items():
        image = paint().convert("RGB")
        noise = Image.effect_noise((SIZE, SIZE), 14).convert("RGB")
        Image.blend(image, noise, 0.045).save(OUT / f"{name}.jpg", quality=84)
    sheet = Image.new("RGB", (5 * 320, 2 * 320))
    for index, name in enumerate(COVERS):
        sheet.paste(Image.open(OUT / f"{name}.jpg").resize((320, 320)), (index % 5 * 320, index // 5 * 320))
    import sys
    if len(sys.argv) > 1:
        sheet.save(sys.argv[1])
