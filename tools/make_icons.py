"""Generates Taarak launcher icons and Play Store artwork (original artwork, drawn procedurally)."""
import math, os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, 'apps', 'mobile', 'android', 'app', 'src', 'main', 'res')
STORE = os.path.join(ROOT, 'store', 'graphics')
INDIGO_TOP, INDIGO_BOT = (58, 44, 130), (28, 21, 69)
SAFFRON_TOP, SAFFRON_BOT = (246, 179, 92), (224, 122, 34)
CREAM = (243, 217, 190)

def star(cx, cy, r, inner=0.38, n=8):
    pts = []
    for i in range(n * 2):
        a = math.pi / n * i - math.pi / 2
        rr = r if i % 2 == 0 else r * inner
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    return pts

def vgrad(size, top, bot):
    w, h = size
    g = Image.new('RGB', (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        g.putpixel((0, y), tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)))
    return g.resize((w, h))

def mark(S, background=True, scale=1.0):
    """Draws the mark on an S x S RGBA canvas (4x supersampled)."""
    k = 4
    N = S * k
    img = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    if background:
        bg = vgrad((N, N), INDIGO_TOP, INDIGO_BOT).convert('RGBA')
        mask = Image.new('L', (N, N), 0)
        ImageDraw.Draw(mask).ellipse((N * 0.02, N * 0.02, N * 0.98, N * 0.98), fill=255)
        img.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(img)
    c = N / 2
    s = scale
    # crescent
    moon = Image.new('L', (N, N), 0)
    md = ImageDraw.Draw(moon)
    R = N * 0.34 * s
    md.ellipse((c - R, c + N * 0.02 * s - R, c + R, c + N * 0.02 * s + R), fill=255)
    md.ellipse((c - R * 1.02, c - N * 0.09 * s - R * 1.02, c + R * 1.02, c - N * 0.09 * s + R * 1.02), fill=0)
    img.paste(Image.new('RGBA', (N, N), CREAM + (235,)), (0, 0), moon)
    # star with vertical gradient
    sm = Image.new('L', (N, N), 0)
    ImageDraw.Draw(sm).polygon(star(c, c - N * 0.06 * s, N * 0.27 * s), fill=255)
    img.paste(vgrad((N, N), SAFFRON_TOP, SAFFRON_BOT).convert('RGBA'), (0, 0), sm)
    r = N * 0.045 * s
    d.ellipse((c - r, c - N * 0.06 * s - r, c + r, c - N * 0.06 * s + r), fill=(255, 246, 232, 255))
    return img.resize((S, S), Image.LANCZOS)

def save(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)

densities = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
for name, px in densities.items():
    m = mark(px)
    save(m, os.path.join(RES, f'mipmap-{name}', 'ic_launcher.png'))
    save(m, os.path.join(RES, f'mipmap-{name}', 'ic_launcher_round.png'))
    fg = mark(int(px * 108 / 48), background=False, scale=0.62)
    save(fg, os.path.join(RES, f'mipmap-{name}', 'ic_launcher_foreground.png'))

os.makedirs(os.path.join(RES, 'mipmap-anydpi-v26'), exist_ok=True)
for n in ('ic_launcher', 'ic_launcher_round'):
    with open(os.path.join(RES, 'mipmap-anydpi-v26', f'{n}.xml'), 'w') as f:
        f.write('<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '    <background android:drawable="@color/ic_launcher_background" />\n'
                '    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n'
                '    <monochrome android:drawable="@mipmap/ic_launcher_foreground" />\n</adaptive-icon>\n')
with open(os.path.join(RES, 'values', 'colors.xml'), 'w') as f:
    f.write('<resources>\n    <color name="ic_launcher_background">#2B2160</color>\n    <color name="brand_indigo">#2B2160</color>\n</resources>\n')

# Play Store: 512x512 icon (no transparency) and 1024x500 feature graphic
icon = Image.new('RGB', (512, 512), INDIGO_BOT)
icon.paste(vgrad((512, 512), INDIGO_TOP, INDIGO_BOT), (0, 0))
icon.paste(mark(512, background=False, scale=0.95), (0, 0), mark(512, background=False, scale=0.95))
save(icon, os.path.join(STORE, 'play-icon-512.png'))

fg = vgrad((1024, 500), INDIGO_TOP, INDIGO_BOT).convert('RGBA')
d = ImageDraw.Draw(fg)
import random
random.seed(7)
for _ in range(90):
    x, y, r = random.randint(0, 1023), random.randint(0, 499), random.choice([1, 1, 1, 2])
    d.ellipse((x - r, y - r, x + r, y + r), fill=(255, 255, 255, random.randint(60, 160)))
m = mark(360)
fg.paste(m, (70, 70), m)
def font(size, bold=True):
    for p in [r'C:\Windows\Fonts\segoeuib.ttf' if bold else r'C:\Windows\Fonts\segoeui.ttf', os.path.join(ROOT, 'backend', 'assets', 'fonts', 'NotoSans-Bold.ttf')]:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()
deva = ImageFont.truetype(os.path.join(ROOT, 'backend', 'assets', 'fonts', 'NotoSansDevanagari-Bold.ttf'), 44)
d.text((480, 120), 'Taarak', font=font(96), fill=(255, 255, 255))
d.text((484, 240), 'तारक', font=deva, fill=(246, 179, 92))
lat = ImageFont.truetype(os.path.join(ROOT, 'backend', 'assets', 'fonts', 'NotoSans-Bold.ttf'), 40)
w = d.textlength('तारक', font=deva)
d.text((484 + w + 12, 236), '·  Vedic Kundali', font=lat, fill=(246, 179, 92))
d.text((484, 318), 'Free birth charts · Hindi & English', font=ImageFont.truetype(os.path.join(ROOT, 'backend', 'assets', 'fonts', 'NotoSans-Regular.ttf'), 28), fill=(227, 221, 247))
d.text((484, 360), 'Detailed PDF reports · Astrologer chat', font=ImageFont.truetype(os.path.join(ROOT, 'backend', 'assets', 'fonts', 'NotoSans-Regular.ttf'), 28), fill=(227, 221, 247))
save(fg.convert('RGB'), os.path.join(STORE, 'feature-graphic-1024x500.png'))
print('icons written')
