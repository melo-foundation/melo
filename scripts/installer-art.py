#!/usr/bin/env python3
# The classic installer's art: backdrops, lockups and shadows as independent parts.
#   scripts/installer-art.py sheet OUT.png [N] [SEED]   N random combinations on one sheet
#   scripts/installer-art.py wizards OUT.png            the wizard looks
#   scripts/installer-art.py parts DIR VERSION [PICKS]  the installer's parts and DIR/art.isi (melo.iss)
#   scripts/installer-art.py picker DIR                 DIR/picker.html: choose the parts in the random pool
# Needs Pillow and ImageMagick.
import math, random, subprocess, sys, tempfile
import numpy as np
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
STILLS = ROOT / 'src/qml/splash/stills'
FONT = '/usr/share/fonts/liberation-sans-fonts/LiberationSans-%s.ttf'
if not Path(FONT % 'Regular').exists():   # on the Windows runner: Segoe UI
    FONT = 'C:/Windows/Fonts/segoeui%s.ttf'
def font_path(style): return FONT % ({'Regular': '', 'Bold': 'b'}[style] if 'segoe' in FONT else style)

def hexrgb(h): h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def blend(a, b, t): return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
def lum(c):
    def ch(v): v /= 255; return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in c[:3]); return 0.2126 * r + 0.7152 * g + 0.0722 * b
def contrast(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True); return (la + 0.05) / (lb + 0.05)

def mean_colour(im):
    a = np.asarray(im.convert('RGBA')).reshape(-1, 4); a = a[a[:, 3] > 128]
    return tuple(a[:, :3].mean(0)) if len(a) else (0, 0, 0)

# --- backdrops: each (w, h) -> RGB image ------------------------------------------------
import numpy as np
PAIRS = {   # melo's own colours first; the Office pair as the homage
    'melo blue': ('#2870CC', '#000000'), 'melo night': ('#2870CC', '#16161a'),
    'teal': ('#0E7C86', '#000000'), 'violet': ('#5B3FD1', '#0B0B1A'),
    'crimson': ('#B3264A', '#000000'), 'office blue': ('#0000FF', '#000000'),
    'amber': ('#C77A12', '#120A02'), 'mint': ('#1FA37A', '#03140F'),
    'magenta': ('#B0279C', '#0D0410'), 'steel': ('#5A7690', '#0B0F14'),
}
def _img(a): return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
def _ramp(top, bottom, t):   # t in [0, 1], any shape -> RGB array
    t = t[..., None]; return np.array(top) * (1 - t) + np.array(bottom) * t
def _field(w, h, kind):
    y, x = np.mgrid[0:h, 0:w].astype(float)
    if kind == 'down': return y / max(1, h - 1)
    if kind == 'across': return x / max(1, w - 1)
    if kind == 'diagonal': return (x + y) / (w + h - 2)
    if kind == 'radial': return np.minimum(1, np.hypot(x, y) / np.hypot(w, h))
    if kind == 'centre': return np.minimum(1, np.hypot(x - w / 2, y - h / 3) / (0.75 * np.hypot(w, h)))
def banded(top, bottom, kind='down', bands=256):
    def f(w, h):   # Inno 6.3's own look: 256 bands
        t = np.floor(_field(w, h, kind) * (bands - 1e-9)) / (bands - 1); return _img(_ramp(top, bottom, t))
    return f
BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]])
def dithered(top, bottom, kind='down', steps=6, block=2):
    def f(w, h):   # 16-colour era: ordered 4x4 dither between neighbouring ramp steps
        t = _field(w, h, kind) * (steps - 1); i = np.minimum(np.floor(t), steps - 2); fr = t - i
        y, x = np.mgrid[0:h, 0:w]; th = (BAYER[(y // block) % 4, (x // block) % 4] + 0.5) / 16
        k = (i + (fr > th)) / (steps - 1); return _img(_ramp(top, bottom, k))
    return f
def scanlines(top, bottom):
    def f(w, h):   # CRT: the gradient, dark every third row, a vignette
        a = _ramp(top, bottom, _field(w, h, 'down')); a[::3] *= 0.55
        a *= (1 - 0.55 * _field(w, h, 'centre') ** 2)[..., None]; return _img(a)
    return f
def halftone(top, bottom, cell=10):
    def f(w, h):   # print dots: their size follows the gradient
        y, x = np.mgrid[0:h, 0:w].astype(float); t = _field(w, h, 'down')
        cx = (x % cell) - cell / 2 + 0.5; cy = (y % cell) - cell / 2 + 0.5
        dot = np.hypot(cx, cy) < (1 - t) * cell * 0.62
        a = np.where(dot[..., None], np.array(top) * 0.95, np.array(bottom) * 0.9 + np.array(top) * 0.1); return _img(a)
    return f
def blueprint(ground):
    def f(w, h):   # a drafting sheet: fine grid every 16 px, a heavier one every 80
        y, x = np.mgrid[0:h, 0:w]; a = _ramp(ground, tuple(v * 0.55 for v in ground), _field(w, h, 'radial'))
        fine = (x % 16 == 0) | (y % 16 == 0); heavy = (x % 80 == 0) | (y % 80 == 0)
        a[fine] = a[fine] * 0.7 + 255 * 0.3 * 0.5; a[heavy] = a[heavy] * 0.5 + 255 * 0.5 * 0.6; return _img(a)
    return f
def starfield(top, bottom, seed=3):
    def f(w, h):
        a = _ramp(top, bottom, _field(w, h, 'down')); r = np.random.default_rng(seed)
        n = w * h // 900
        xs, ys, br = r.integers(0, w, n), r.integers(0, h, n), r.uniform(90, 255, n)
        a[ys, xs] = br[:, None]; big = r.random(n) < 0.12
        for dx, dy in ((1, 0), (0, 1), (-1, 0), (0, -1)):
            a[np.clip(ys[big] + dy, 0, h - 1), np.clip(xs[big] + dx, 0, w - 1)] = (br[big] * 0.6)[:, None]
        return _img(a)
    return f
def splash_ground(wash):
    def f(w, h):   # the splash's #16161a with a wash of a look's colour from the top
        return banded(blend(wash, hexrgb('#16161a'), 0.55), hexrgb('#16161a'))(w, h)
    return f
def backdrops():
    out = {}
    for name, (a, b) in PAIRS.items():
        a, b = hexrgb(a), hexrgb(b)
        for kind in ('down', 'across', 'diagonal', 'radial'):
            out[f'bands {kind} {name}'] = banded(a, b, kind)
        out[f'dither {name}'] = dithered(a, b)
        out[f'dither diagonal {name}'] = dithered(a, b, 'diagonal')
        out[f'crt {name}'] = scanlines(a, b)
        out[f'halftone {name}'] = halftone(a, b)
        out[f'starfield {name}'] = starfield(tuple(v * 0.25 for v in a), b)
    for name in ('melo blue', 'teal', 'violet', 'steel'):
        out[f'blueprint {name}'] = blueprint(blend(hexrgb(PAIRS[name][0]), (0, 0, 0), 0.35))
    for still in sorted(STILLS.glob('*.webp')):   # each splash look's own colour as the wash
        out[f'splash ground {still.stem}'] = splash_ground(tuple(round(v) for v in mean_colour(Image.open(still).convert('RGBA'))))
    return out

# --- lockups: name -> RGBA image ----------------------------------------------------------
def lockups(tmp):
    out = {}
    subprocess.run(['magick', '-background', 'none', '-density', '400', str(ROOT / 'resources/melo-lockup-white.svg'),
                    '-resize', '1120x', tmp + '/flat.png'], check=True)
    flat = Image.open(tmp + '/flat.png').convert('RGBA'); out['flat white'] = flat.crop(flat.getbbox())
    for p in sorted(STILLS.glob('*.webp')):
        im = Image.open(p).convert('RGBA'); out[p.stem] = im.crop(im.getbbox())
    return out

SHADOWS = ('soft', 'hard', 'long', 'glow', 'outline', 'none')
def place(bg, logo, x, y, height, shadow):
    lw = round(logo.width * height / logo.height); logo = logo.resize((lw, height), Image.LANCZOS)
    a = logo.getchannel('A')
    def stamp(alpha, colour, off, blur=0):
        sh = Image.new('RGBA', logo.size, colour + (0,)); sh.putalpha(alpha)
        pad = blur * 3
        if blur:
            big = Image.new('RGBA', (logo.width + 2 * pad, logo.height + 2 * pad), colour + (0,)); big.paste(sh, (pad, pad))
            sh = big.filter(ImageFilter.GaussianBlur(blur))
        bg.paste(sh, (x + off[0] - pad, y + off[1] - pad), sh)
    if shadow == 'soft': stamp(a.point(lambda v: v * 0.85), (0, 0, 0), (0, 6), 4)
    elif shadow == 'hard': stamp(a.point(lambda v: v * 0.85), (0, 0, 0), (5, 5))
    elif shadow == 'long':   # an extruded 1990s drop: one step a pixel, 10 deep
        for k in range(10, 0, -1): stamp(a.point(lambda v: v * 0.6), (0, 0, 0), (k, k))
    elif shadow == 'glow':
        c = tuple(min(255, int(v * 1.2 + 40)) for v in mean_colour(logo)); stamp(a, c, (0, 0), 8); stamp(a.point(lambda v: v * 0.6), c, (0, 0), 3)
    elif shadow == 'outline':
        for dx, dy in ((-2, 0), (2, 0), (0, -2), (0, 2), (-2, -2), (2, 2), (-2, 2), (2, -2)): stamp(a, (0, 0, 0), (dx, dy))
    bg.paste(logo, (x, y), logo)
    return lw

def wrap(d, text, font, width):
    # break each paragraph into lines that fit the column
    out = []
    for para in text.split('\n'):
        line = ''
        for word in para.split(' '):
            t = (line + ' ' + word).strip()
            if line and d.textlength(t, font=font) > width: out.append(line); line = word
            else: line = t
        out.append(line)
    return '\n'.join(out)
def caption_buttons(d, x1, y0, h, which, glyph=(30, 30, 30), w=46):
    # Windows 11 caption buttons, flush with the top-right corner: '-' minimise, 'x' close
    for i, kind in enumerate(reversed(which)):
        bx = x1 - (i + 1) * w; cx, cy = bx + w // 2, y0 + h // 2
        if kind == 'x': d.line([cx - 5, cy - 5, cx + 5, cy + 5], fill=glyph); d.line([cx - 5, cy + 5, cx + 5, cy - 5], fill=glyph)
        else: d.line([cx - 5, cy, cx + 5, cy], fill=glyph)
def wizard(bg, large, glyph):
    # Inno Setup 6 classic wizard on Windows 11, welcome page, 100%
    f = lambda s, z: ImageFont.truetype(font_path(s), z)
    dw, dh = 503, 392; x0, y0 = (bg.width - dw) // 2, (bg.height - dh) // 2
    sh = Image.new('RGBA', (dw + 40, dh + 40), (0, 0, 0, 0)); ImageDraw.Draw(sh).rectangle([20, 24, dw + 20, dh + 24], fill=(0, 0, 0, 120))
    sh = sh.filter(ImageFilter.GaussianBlur(10)); bg.paste(sh, (x0 - 20, y0 - 20), sh)
    d = ImageDraw.Draw(bg)
    d.rectangle([x0, y0, x0 + dw - 1, y0 + dh - 1], fill=(240, 240, 240), outline=(120, 120, 120))
    d.rectangle([x0 + 1, y0 + 1, x0 + dw - 2, y0 + 31], fill=(255, 255, 255))
    ic = glyph.resize((16, 16), Image.LANCZOS); bg.paste(ic, (x0 + 10, y0 + 9), ic)
    d.text((x0 + 34, y0 + 8), 'Setup - melo', font=f('Regular', 12), fill=(0, 0, 0))
    caption_buttons(d, x0 + dw - 1, y0 + 1, 31, '-x')   # a fixed-size wizard: minimise and close
    cy = y0 + 32; bg.paste(large, (x0 + 1, cy))
    d.rectangle([x0 + 165, cy, x0 + dw - 2, cy + 313], fill=(255, 255, 255))
    col = dw - 176 - 20   # Inno's welcome column, its right margin kept
    t1 = wrap(d, 'Welcome to the melo Setup Wizard', f('Bold', 15), col)
    d.multiline_text((x0 + 176, cy + 12), t1, font=f('Bold', 15), fill=(0, 0, 0), spacing=4)
    ty = cy + 12 + d.multiline_textbbox((0, 0), t1, font=f('Bold', 15), spacing=4)[3] + 16
    d.multiline_text((x0 + 176, ty), wrap(d, 'This will install melo 0.5.0 on your computer.\n\nIt is recommended that you close all other '
                     'applications before continuing.\n\nClick Next to continue, or Cancel to exit Setup.', f('Regular', 12), col),
                     font=f('Regular', 12), fill=(0, 0, 0), spacing=4)
    d.line([x0 + 1, cy + 314, x0 + dw - 2, cy + 314], fill=(160, 160, 160))
    for i, lab in enumerate(['Next >', 'Cancel']):
        bx = x0 + dw - 172 + i * 84; by = cy + 326
        d.rectangle([bx, by, bx + 75, by + 22], fill=(253, 253, 253), outline=(0, 120, 215) if i == 0 else (173, 173, 173))
        tw = d.textlength(lab, font=f('Regular', 12)); d.text((bx + (75 - tw) / 2, by + 4), lab, font=f('Regular', 12), fill=(0, 0, 0))

MIN_CONTRAST = 3.5   # WCAG large text is 3:1; the stills are busier than flat text
MIN_GLOW = 4.5       # a glow lightens the ground round the letters
WEAK = {('dither diagonal amber', 'neon')}   # passes the floor but reads weakly (user, 2026-11-17)
def behind(bg):
    # the backdrop's mean under the lockup's own shape at 16,14, 104 high (every lockup shares the stills' box)
    a = flat_lockup((255, 255, 255)); w = round(a.width * 104 / a.height)
    A = np.asarray(a.resize((w, 104), Image.LANCZOS).getchannel('A')).astype(float)[..., None] / 255
    g = np.asarray(bg.crop((16, 14, 16 + w, 118)).convert('RGB')).astype(float)
    return tuple((g * A).sum((0, 1)) / A.sum())
def combination(rng, bds, lks, seen):
    # re-pick until the lockup reads against the backdrop behind it
    # each backdrop family is as likely as any other, whatever its number of colourings
    families = sorted({k.split(' ')[0] for k in bds})
    while True:
        fam = rng.choice(families)
        b = rng.choice(sorted(k for k in bds if k.split(' ')[0] == fam))
        bg = bds[b](1024, 640)
        box = behind(bg)
        # the lockup is re-picked on the chosen backdrop, so dark grounds are not favoured
        for _ in range(60):
            l, s = rng.choice(sorted(lks)), rng.choice(SHADOWS)
            c = 0 if (b, l) in WEAK else contrast(mean_colour(lks[l]), box)
            if (b, l) not in seen and c >= (MIN_GLOW if s == 'glow' else MIN_CONTRAST): seen.add((b, l)); return b, l, s, bg, c

def main():
    if len(sys.argv) < 3 or sys.argv[1] != 'sheet': sys.exit(__doc__ or 'usage: installer-art.py sheet OUT.png [N] [SEED]')
    out, n = sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 12
    seed = int(sys.argv[4]) if len(sys.argv) > 4 else random.randrange(1 << 30)
    rng = random.Random(seed); tmp = tempfile.mkdtemp()
    bds, lks = backdrops(), lockups(tmp)
    subprocess.run(['magick', '-background', 'none', '-density', '300', str(ROOT / 'resources/melo.svg'),
                    '-resize', '256x256', tmp + '/tile.png'], check=True)
    art = look_art(bds, part_lockups(), Image.open(tmp + '/tile.png').convert('RGBA'))
    tiles, seen = [], set()
    for _ in range(n):
        b, l, s, bg, c = combination(rng, bds, lks, seen)
        bg = bg.convert('RGBA'); place(bg, lks[l], 16, 14, 104, s)
        look = look_for(b, rng); draw_look(look, bg, art)
        t = bg.convert('RGB').resize((512, 320), Image.LANCZOS)
        lab = Image.new('RGB', (512, 346), (36, 36, 40)); lab.paste(t, (0, 26))
        ImageDraw.Draw(lab).text((8, 5), f'{b} · {l} · {s} · {look} · {c:.1f}:1',
                                 font=ImageFont.truetype(font_path('Regular'), 13), fill=(235, 235, 235))
        tiles.append(lab)
    cols = 3; rows = (n + cols - 1) // cols
    sheet = Image.new('RGB', (cols * 512 + (cols - 1) * 6, rows * 346 + (rows - 1) * 6), (16, 16, 18))
    for i, t in enumerate(tiles): sheet.paste(t, ((i % cols) * 518, (i // cols) * 352))
    sheet.save(out); print(out, sheet.size, 'seed', seed, f'{len(bds)} backdrops, {len(lks)} lockups, {len(SHADOWS)} shadows')


# --- wizard looks ---------------------------------------------------------------------------
def _f(style, size): return ImageFont.truetype(font_path(style), size)
def bevel(d, box, up=True, deep=2):
    x0, y0, x1, y1 = box
    hi, lo, dk = (255, 255, 255), (128, 128, 128), (0, 0, 0)
    a, b = (hi, dk) if up else (dk, hi)
    d.line([x0, y1, x0, y0, x1, y0], fill=a); d.line([x0, y1, x1, y1, x1, y0], fill=b)
    if deep > 1:
        a2, b2 = ((223, 223, 223), lo) if up else (lo, (223, 223, 223))
        d.line([x0 + 1, y1 - 1, x0 + 1, y0 + 1, x1 - 1, y0 + 1], fill=a2); d.line([x0 + 1, y1 - 1, x1 - 1, y1 - 1, x1 - 1, y0 + 1], fill=b2)
W95 = {'face': (192, 192, 192), 'light': (223, 223, 223), 'hi': (255, 255, 255), 'shadow': (128, 128, 128), 'dark': (0, 0, 0)}
def w95_edge(d, box, kind):
    # Windows 95's 2 px edges: raised = white/light over black/grey; sunken the reverse
    x0, y0, x1, y1 = box
    o_tl, o_br, i_tl, i_br = {'raised': ('light', 'dark', 'hi', 'shadow'), 'button': ('hi', 'dark', 'light', 'shadow'),
                              'sunken': ('shadow', 'hi', 'dark', 'light')}[kind]
    d.line([x0, y1 - 1, x0, y0, x1 - 1, y0], fill=W95[o_tl]); d.line([x0, y1, x1, y1, x1, y0], fill=W95[o_br])
    d.line([x0 + 1, y1 - 2, x0 + 1, y0 + 1, x1 - 2, y0 + 1], fill=W95[i_tl]); d.line([x0 + 1, y1 - 1, x1 - 1, y1 - 1, x1 - 1, y0 + 1], fill=W95[i_br])
def w95_text(d, xy, text, bold=False, fill=(0, 0, 0), size=11):
    d.text(xy, text, font=_f('Bold' if bold else 'Regular', size), fill=fill, spacing=2)
def w95_button(d, box, label, default=False, disabled=False):
    x0, y0, x1, y1 = box
    if default: d.rectangle(box, outline=W95['dark']); x0, y0, x1, y1 = x0 + 1, y0 + 1, x1 - 1, y1 - 1
    d.rectangle([x0, y0, x1, y1], fill=W95['face']); w95_edge(d, (x0, y0, x1, y1), 'button')
    tw = d.textlength(label, font=_f('Regular', 11)); tx, ty = x0 + (x1 - x0 - tw) / 2, y0 + (y1 - y0 - 12) / 2
    if disabled: w95_text(d, (tx + 1, ty + 1), label, fill=W95['hi']); w95_text(d, (tx, ty), label, fill=W95['shadow'])
    else: w95_text(d, (tx, ty), label)
    if default:   # the dotted focus rectangle inside the face
        for x in range(x0 + 4, x1 - 3, 2): d.point([(x, y0 + 4), (x, y1 - 4)], fill=W95['dark'])
        for y in range(y0 + 4, y1 - 3, 2): d.point([(x0 + 4, y), (x1 - 4, y)], fill=W95['dark'])
W95_HOLE = (14, 36, 164, 282)   # the wizard image, inside its sunken frame
def wizard_image(look, bds, glyph, k=1):
    # each look's own 164x314 wizard image: classic on Inno 6.3's bands, Win95 dithered with a 1-bit glyph
    if look == 'classic':
        im = bds['bands down melo blue'](164 * k, 314 * k).convert('RGBA'); g = glyph.resize((120 * k, 120 * k), Image.LANCZOS)
        im.alpha_composite(g, (22 * k, 170 * k)); return im.convert('RGB')
    im = bds['dither melo blue'](164, 314).convert('RGBA'); g = glyph.resize((120, 120), Image.LANCZOS)
    a = g.getchannel('A').point(lambda v: 255 if v > 127 else 0)
    rgb = g.convert('RGB').quantize(16, dither=Image.Dither.NONE).convert('RGB'); rgb.putalpha(a)
    sh = Image.new('RGBA', g.size, (0, 0, 0, 255)); sh.putalpha(a)
    im.alpha_composite(sh, (26, 154)); im.alpha_composite(rgb, (22, 150))   # clear of the 282 px frame's bottom
    return im.convert('RGB').resize((164 * k, 314 * k), Image.NEAREST)   # pixels stay square at 2x
def look_art(bds, lks, glyph):
    a = lks['a']; sq = a.crop((0, 0, a.height, a.height))   # the hologram tile
    dl = Image.new('RGB', (164, 314), (22, 22, 26)); sg = sq.resize((120, 120), Image.LANCZOS); dl.paste(sg, (22, 150), sg)
    return {'glyph': glyph, 'classic large': wizard_image('classic', bds, glyph), 'win95 large': wizard_image('win95', bds, glyph),
            'dark large': dl, 'hifi tile': sq}
def draw_look(name, bg, art):
    if name == 'classic': wizard(bg, art['classic large'], art['glyph'])
    else: LOOKS[name](bg, art)
def look_win95(bg, art):
    dw, dh = 503, 392; x0, y0 = (bg.width - dw) // 2, (bg.height - dh) // 2; d = ImageDraw.Draw(bg)
    d.rectangle([x0, y0, x0 + dw, y0 + dh], fill=W95['face']); w95_edge(d, (x0, y0, x0 + dw, y0 + dh), 'raised')
    for i in range(dw - 5):   # Windows 98's active caption: navy to light blue
        d.line([x0 + 3 + i, y0 + 3, x0 + 3 + i, y0 + 20], fill=blend((0, 0, 128), (16, 132, 208), i / (dw - 6)))
    ic = art['glyph'].resize((16, 16), Image.LANCZOS); bg.paste(ic, (x0 + 5, y0 + 4), ic)
    w95_text(d, (x0 + 25, y0 + 5), 'melo Setup', bold=True, fill=W95['hi'])
    bx, by = x0 + dw - 21, y0 + 5   # a wizard's caption has close only
    d.rectangle([bx, by, bx + 15, by + 13], fill=W95['face']); w95_edge(d, (bx, by, bx + 15, by + 13), 'button')
    for t in (0, 1): d.line([bx + 4 + t, by + 3, bx + 10 + t, by + 9], fill=W95['dark']); d.line([bx + 4 + t, by + 9, bx + 10 + t, by + 3], fill=W95['dark'])
    hx, hy, hw, hh = W95_HOLE
    w95_edge(d, (x0 + hx - 2, y0 + hy - 2, x0 + hx + hw + 1, y0 + hy + hh + 1), 'sunken')
    bg.paste(art['win95 large'].crop((0, 16, hw, 16 + hh)), (x0 + hx, y0 + hy))
    tx = x0 + 196
    w95_text(d, (tx, y0 + 38), 'Welcome to the melo Setup Wizard', bold=True, size=13)
    w95_text(d, (tx, y0 + 66), wrap(d, 'This wizard installs melo 0.5.0 on your computer.\n\nIt is recommended that you close all '
                                    'other programs before continuing.', _f('Regular', 11), x0 + dw - 16 - tx))
    w95_text(d, (tx, y0 + 166), 'Install melo in this folder:')
    ex0, ey0, ex1, ey1 = tx, y0 + 184, x0 + dw - 16, y0 + 205
    d.rectangle([ex0, ey0, ex1, ey1], fill=W95['hi']); w95_edge(d, (ex0, ey0, ex1, ey1), 'sunken')
    w95_text(d, (ex0 + 5, ey0 + 4), 'C:\\Program Files\\melo')
    w95_button(d, (x0 + dw - 91, y0 + 212, x0 + dw - 16, y0 + 234), 'Browse...')
    w95_text(d, (tx, y0 + 262), 'Click Next to continue.')
    d.line([x0 + 8, y0 + dh - 42, x0 + dw - 8, y0 + dh - 42], fill=W95['shadow']); d.line([x0 + 8, y0 + dh - 41, x0 + dw - 8, y0 + dh - 41], fill=W95['hi'])
    by = y0 + dh - 32
    w95_button(d, (x0 + dw - 262, by, x0 + dw - 187, by + 22), '< Back', disabled=True)
    w95_button(d, (x0 + dw - 187, by, x0 + dw - 112, by + 22), 'Next >', default=True)
    w95_button(d, (x0 + dw - 99, by, x0 + dw - 24, by + 22), 'Cancel')
def look_dark(bg, art):
    dw, dh = 503, 392; x0, y0 = (bg.width - dw) // 2, (bg.height - dh) // 2
    sh = Image.new('RGBA', (dw + 60, dh + 60), (0, 0, 0, 0)); ImageDraw.Draw(sh).rounded_rectangle([30, 34, dw + 30, dh + 34], 8, fill=(0, 0, 0, 160))
    sh = sh.filter(ImageFilter.GaussianBlur(14)); bg.paste(sh, (x0 - 30, y0 - 30), sh); d = ImageDraw.Draw(bg)
    d.rounded_rectangle([x0, y0, x0 + dw, y0 + dh], 8, fill=(28, 28, 34), outline=(58, 58, 68))
    d.rectangle([x0 + 1, y0 + 8, x0 + dw - 1, y0 + 31], fill=(22, 22, 26)); d.rounded_rectangle([x0 + 1, y0 + 1, x0 + dw - 1, y0 + 20], 8, fill=(22, 22, 26))
    ic = art['glyph'].resize((16, 16), Image.LANCZOS); bg.paste(ic, (x0 + 10, y0 + 8), ic)
    d.text((x0 + 34, y0 + 8), 'Setup - melo', font=_f('Regular', 12), fill=(220, 220, 228))
    caption_buttons(d, x0 + dw - 1, y0 + 1, 31, '-x', glyph=(220, 220, 228))
    cy = y0 + 32; big = art['dark large']; bg.paste(big, (x0 + 1, cy))
    d.text((x0 + 180, cy + 14), 'Welcome to melo', font=_f('Bold', 18), fill=(244, 244, 247))
    d.multiline_text((x0 + 180, cy + 52), wrap(d, 'Setup installs melo 0.5.0 on this computer.\n\nClose other applications before '
                     'continuing.\n\nClick Next to continue, or Cancel to exit.', _f('Regular', 12), dw - 180 - 20),
                     font=_f('Regular', 12), fill=(176, 176, 188), spacing=4)
    d.line([x0 + 1, cy + 314, x0 + dw - 1, cy + 314], fill=(48, 48, 58))
    for i, lab in enumerate(['Next', 'Cancel']):
        bx = x0 + dw - 182 + i * 90; by = cy + 326
        if i == 0: d.rounded_rectangle([bx, by, bx + 80, by + 24], 5, fill=(40, 112, 204))
        else: d.rounded_rectangle([bx, by, bx + 80, by + 24], 5, fill=(40, 40, 48), outline=(70, 70, 82))
        tw = d.textlength(lab, font=_f('Bold', 12)); d.text((bx + (80 - tw) / 2, by + 5), lab, font=_f('Bold', 12), fill=(244, 244, 247))
def glow_text(bg, xy, text, font, colour):
    layer = Image.new('RGBA', bg.size, (0, 0, 0, 0)); ImageDraw.Draw(layer).text(xy, text, font=font, fill=colour + (255,))
    halo = layer.filter(ImageFilter.GaussianBlur(4)); bg.alpha_composite(halo); bg.alpha_composite(halo); bg.alpha_composite(layer)
HIFI = ROOT / 'src/qml/themes/hifi/pictures'
HIFI_TINTS = {'amber': (255, 180, 68), 'green': (109, 255, 156)}   # Hi-Fi's display tints (scripts/hifi-render/colours.py)
def nine(src, size, cut=16):
    # a nine-slice stretch of one of Hi-Fi's pictures
    im = src if isinstance(src, Image.Image) else Image.open(src).convert('RGBA'); w, h = size; c = min(cut, im.width // 2 - 1, im.height // 2 - 1)
    out = Image.new('RGBA', (w, h), (0, 0, 0, 0)); W_, H_ = im.size
    xs, ys = [(0, c, 0, c), (c, W_ - c, c, w - c), (W_ - c, W_, w - c, w)], [(0, c, 0, c), (c, H_ - c, c, h - c), (H_ - c, H_, h - c, h)]
    for sx0, sx1, dx0, dx1 in xs:
        for sy0, sy1, dy0, dy1 in ys:
            if dx1 > dx0 and dy1 > dy0: out.paste(im.crop((sx0, sy0, sx1, sy1)).resize((dx1 - dx0, dy1 - dy0), Image.LANCZOS), (dx0, dy0))
    return out
def brushed(w, h, seed=5):
    # Hi-Fi's graphite: dark metal with horizontal grain
    r = np.random.default_rng(seed); base = np.linspace(54, 26, h)[:, None] + np.zeros((h, w))
    grain = r.normal(0, 1, (h, w)); grain = np.cumsum(grain, axis=1) / 18; grain -= grain.mean(axis=1, keepdims=True)
    v = base + np.clip(grain, -7, 7) + r.normal(0, 1.6, (h, w)); a = np.stack([v, v + 2, v + 5], -1)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).convert('RGBA')
def vfd_strip(w, h, tint, left, right, k=1):
    # Hi-Fi's readout: a recessed display strip, two short lines of lit text in the display's tint
    src = Image.open(HIFI / 'display.png').convert('RGBA'); src = src.crop(src.getbbox())   # it carries 16 px of clear above the bezel
    tc = HIFI_TINTS[tint]; im = nine(src, (w * k, h * k), 6 * k)
    f = ImageFont.truetype(font_path('Regular'), 13 * k)
    ty = (h * k - 13 * k) // 2 - k
    glow_text(im, (12 * k, ty), left, f, tc)
    rw = ImageDraw.Draw(im).textlength(right, font=f); glow_text(im, (w * k - 12 * k - rw, ty), right, f, tuple(round(v * 0.75) for v in tc))
    return im
def look_vfd(bg, art, tint='amber'):
    # a component front panel: brushed graphite, one readout strip, Hi-Fi's keys; only the readout and Next's lamp are lit
    dw, dh = 503, 392; x0, y0 = (bg.width - dw) // 2, (bg.height - dh) // 2
    sh = Image.new('RGBA', (dw + 60, dh + 60), (0, 0, 0, 0)); ImageDraw.Draw(sh).rectangle([30, 36, dw + 30, dh + 36], fill=(0, 0, 0, 170))
    bg.alpha_composite(sh.filter(ImageFilter.GaussianBlur(14)), (x0 - 30, y0 - 30))
    bg.alpha_composite(brushed(dw, dh), (x0, y0)); d = ImageDraw.Draw(bg)
    d.rectangle([x0, y0, x0 + dw - 1, y0 + dh - 1], outline=(12, 12, 13)); d.line([x0 + 1, y0 + 1, x0 + dw - 2, y0 + 1], fill=(96, 98, 104))
    ink, dim = (209, 209, 210), (150, 151, 154)
    d.text((x0 + 12, y0 + 8), 'melo Setup', font=_f('Regular', 13), fill=ink)
    k = nine(HIFI / 'tb-rest.png', (24, 20), 8); bg.alpha_composite(k, (x0 + dw - 30, y0 + 5))   # Hi-Fi's close key
    cx, cy = x0 + dw - 18, y0 + 15
    d.line([cx - 4, cy - 4, cx + 4, cy + 4], fill=ink, width=2); d.line([cx - 4, cy + 4, cx + 4, cy - 4], fill=ink, width=2)
    bg.alpha_composite(vfd_strip(dw - 24, 34, tint, 'melo 0.5.0', 'Welcome'), (x0 + 12, y0 + 34))
    tile = art.get('hifi tile') or art['glyph']   # the silver bevel tile, Hi-Fi's metal
    g = tile.resize((96, 96), Image.LANCZOS); bg.alpha_composite(g, (x0 + 28, y0 + 96))
    tx = x0 + 152; col = x0 + dw - 24 - tx
    d.text((tx, y0 + 92), 'Welcome to melo', font=_f('Bold', 17), fill=(232, 232, 234))
    d.multiline_text((tx, y0 + 124), wrap(d, 'Setup installs melo 0.5.0 on this computer.\n\nClose other applications before continuing.\n\n'
                     'Click Next to continue, or Cancel to exit.', _f('Regular', 12), col), font=_f('Regular', 12), fill=dim, spacing=5)
    yb = y0 + dh - 56   # a machined seam above the keys
    d.line([x0 + 1, yb, x0 + dw - 2, yb], fill=(10, 10, 11)); d.line([x0 + 1, yb + 1, x0 + dw - 2, yb + 1], fill=(72, 74, 78))
    for i, lab in enumerate(['Back', 'Next', 'Cancel']):   # Hi-Fi's keys; Next carries the lit lamp
        bx = x0 + dw - 276 + i * 88; by = y0 + dh - 42
        bg.alpha_composite(nine(HIFI / 'key-rest.png', (80, 28), 14), (bx, by))
        f = _f('Regular', 12); tw = d.textlength(lab, font=f); off = 6 if i == 1 else 0
        d.text((bx + (80 - tw) / 2 + off, by + 7), lab, font=f, fill=ink if i else (110, 110, 112))
        if i == 1:
            led = Image.open(HIFI / f'lamp-led-{tint}.png').convert('RGBA').resize((10, 12), Image.LANCZOS); bg.alpha_composite(led, (bx + 12, by + 8))
def look_vfd_green(bg, art): look_vfd(bg, art, 'green')

ERA = {'classic': 'bands down melo blue', 'win95': 'dither melo blue', 'dark': 'splash ground a', 'vfd': 'crt amber', 'vfd green': 'crt mint'}
def wizard_sheet(out):
    # every wizard look whole, on a backdrop of its era
    bds, lks = backdrops(), part_lockups()
    art = look_art(bds, lks, Image.open(ROOT / 'resources/melo.png').convert('RGBA'))
    tiles = []
    for name, bd in ERA.items():
        bg = bds[bd](1024, 640).convert('RGBA'); place(bg, lks['flat white'], 16, 14, 104, 'soft'); draw_look(name, bg, art)
        t = Image.new('RGB', (1024, 640 + 30), (36, 36, 40)); t.paste(bg.convert('RGB'), (0, 30))
        ImageDraw.Draw(t).text((10, 6), f'{name} · {bd}', font=_f('Bold', 16), fill=(240, 240, 240)); tiles.append(t)
    sheet = Image.new('RGB', (1024, sum(t.height for t in tiles) + 8 * (len(tiles) - 1)), (16, 16, 18)); y = 0
    for t in tiles: sheet.paste(t, (0, y)); y += t.height + 8
    sheet.save(out); print(out, sheet.size)


# --- the installer's parts -------------------------------------------------------------------
BOX = (56, 28, 1050, 372)   # every splash still draws the lockup in this box
def flat_lockup(colour):
    # the flat lockup from the splash art layers, fitted to the stills' box
    art = ROOT / 'src/qml/splash/art'
    a = np.maximum(np.asarray(Image.open(art / 'lockup-tile-cut.png').convert('RGBA'))[..., 3],
                   np.asarray(Image.open(art / 'lockup-wordmark.png').convert('RGBA'))[..., 3])
    m = Image.fromarray(a); m = m.crop(m.getbbox()).resize((BOX[2] - BOX[0], BOX[3] - BOX[1]), Image.LANCZOS)
    im = Image.new('RGBA', m.size, colour + (0,)); im.putalpha(m); return im
def part_lockups():
    out = {'flat white': flat_lockup((255, 255, 255))}
    for p in sorted(STILLS.glob('*.webp')): out[p.stem] = Image.open(p).convert('RGBA').crop(BOX)
    return out
PAD = 24   # room round a lockup for its shadow, in 1x pixels
def shadow_layer(alpha, style, k):
    # alpha: the lockup's coverage at scale k; returns an RGBA layer PAD*k larger on each side
    w, h = alpha.size; P = PAD * k
    def at(a, colour, dx, dy, blur=0, op=1.0):
        layer = Image.new('RGBA', (w + 2 * P, h + 2 * P), colour + (0,))
        m = Image.new('L', layer.size, 0); m.paste(a.point(lambda v: round(v * op)), (P + dx * k, P + dy * k))
        if blur: m = m.filter(ImageFilter.GaussianBlur(blur * k))
        layer.putalpha(m); return layer
    if style == 'soft': return at(alpha, (0, 0, 0), 0, 6, 4, 0.85)
    if style == 'hard': return at(alpha, (0, 0, 0), 5, 5, 0, 0.85)
    if style == 'long':
        out = Image.new('RGBA', (w + 2 * P, h + 2 * P), (0, 0, 0, 0))
        for d in range(10, 0, -1): out.alpha_composite(at(alpha, (0, 0, 0), d, d, 0, 0.6))
        return out
    if style == 'glow':
        out = at(alpha, (255, 255, 255), 0, 0, 8, 0.9); out.alpha_composite(at(alpha, (255, 255, 255), 0, 0, 3, 0.5)); return out
    if style == 'outline':
        out = Image.new('RGBA', (w + 2 * P, h + 2 * P), (0, 0, 0, 0))
        for dx, dy in ((-2, 0), (2, 0), (0, -2), (0, 2), (-2, -2), (2, 2), (-2, 2), (2, -2)): out.alpha_composite(at(alpha, (0, 0, 0), dx, dy))
        return out
LOOK_CODE = {'classic': 0, 'win95': 1, 'dark': 2, 'vfd': 3, 'vfd green': 4, 'any': 9}
def family_look(name):
    fam = name.split(' ')[0]
    return {'dither': 'win95', 'halftone': 'win95', 'blueprint': 'win95', 'crt': 'vfd', 'starfield': 'vfd', 'splash': 'dark'}.get(fam, 'any')
def save_png(im, path, colours=None):
    if colours: im = im.quantize(colours, method=Image.Quantize.MEDIANCUT if im.mode == 'RGB' else Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    im.save(path, 'PNG', optimize=True)
def question_icon():
    # a 32 px question icon in the Windows 98 idiom: a white speech bubble, black edge, grey shadow, blue mark
    k = 8; im = Image.new('RGBA', (32 * k, 32 * k), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    def bubble(dx, dy, fill, outline):
        d.ellipse([(2 + dx) * k, (1 + dy) * k, (28 + dx) * k, (24 + dy) * k], fill=fill, outline=outline, width=k)
        d.polygon([((8 + dx) * k, (19 + dy) * k), ((15 + dx) * k, (22 + dy) * k), ((6 + dx) * k, (30 + dy) * k)], fill=fill, outline=outline)
    bubble(2, 2, (128, 128, 128, 255), (128, 128, 128, 255))
    bubble(0, 0, (0, 0, 0, 255), (0, 0, 0, 255))
    d.ellipse([3 * k, 2 * k, 27 * k, 23 * k], fill=(255, 255, 255, 255))
    d.polygon([(9 * k, 19 * k), (14 * k, 21 * k), (8 * k, 27 * k)], fill=(255, 255, 255, 255))
    f = ImageFont.truetype(font_path('Bold'), 20 * k); tw = d.textlength('?', font=f)
    d.text(((30 * k - tw) / 2, 1 * k), '?', font=f, fill=(0, 0, 255, 255))
    return im.resize((32, 32), Image.LANCZOS)

def skin(out, lks, glyph):
    # the wizard looks' pictures for melo.iss: the caption icon, the welcome images and the VFD readout's bezel
    art = look_art(backdrops(), lks, glyph)
    for px in range(16, 49):   # the Win95 caption's icon at every ScaleX(16) up to 300%
        save_png(glyph.resize((px, px), Image.LANCZOS), out / f'icon-{px}.png')
    q = question_icon()
    for px in range(32, 97):   # the Win95 exit question's icon at every ScaleX(32) up to 300%
        save_png(q.resize((px, px), Image.LANCZOS) if px != 32 else q, out / f'question-{px}.png')
    for k in (1, 2):
        S = lambda im, name: save_png(im, out / f'{name}-{k}.png')
        S(art['dark large'].resize((164 * k, 314 * k), Image.LANCZOS), 'wz-dark')
        S(art['hifi tile'].resize((100 * k, 100 * k), Image.LANCZOS), 'wz-vfd')
        S(glyph.resize((40 * k, 40 * k), Image.LANCZOS), 'wzs')   # the inner pages' corner image
        # the readout's bezel in three parts: the middle is stretched
        src = Image.open(HIFI / 'display.png').convert('RGBA'); src = src.crop(src.getbbox())
        strip = nine(src, (120 * k, 34 * k), 6 * k)
        for n, box in (('l', (0, 0, 12 * k, 34 * k)), ('m', (12 * k, 0, 108 * k, 34 * k)), ('r', (108 * k, 0, 120 * k, 34 * k))): S(strip.crop(box), f'strip-{n}')

def parts(out, version, picks=None):
    import json
    out = Path(out); out.mkdir(parents=True, exist_ok=True)
    bds, lks = backdrops(), part_lockups()
    glyph = Image.open(ROOT / 'resources/melo.png').convert('RGBA')
    chosen = json.loads(Path(picks).read_text()) if picks else {}
    keep = lambda names, key: [n for n in names if n in set(chosen.get(key, names))] or names
    bnames, lnames = keep(sorted(bds), 'backdrops'), keep(sorted(lks), 'lockups')
    shadow_pool = keep(list(SHADOWS), 'shadows'); looks = keep(['classic', 'win95', 'dark', 'vfd', 'vfd green'], 'wizards')
    shapes = {}
    for i, b in enumerate(bnames):
        save_png(bds[b](1920, 1080), out / f'bd{i:03}.png', 256)
    for k in (1, 2):
        save_png(wizard_image('classic', bds, glyph, k), out / f'wz-classic-{k}.png', 256)
        save_png(wizard_image('win95', bds, glyph, k).crop((0, 14 * k, 164 * k, 300 * k)), out / f'wz-win95-{k}.png', 256)   # inside its sunken frame
    for j, l in enumerate(lnames):
        for k in (1, 2):
            im = lks[l].resize((round(lks[l].width * 104 * k / lks[l].height), 104 * k), Image.LANCZOS)
            save_png(im, out / f'lk{j:02}-{k}.png')
            shapes[k] = im.getchannel('A') if l == 'a' else shapes.get(k)
    styles = [s for s in SHADOWS if s != 'none']
    for si, st in enumerate(styles):
        for k in (1, 2): save_png(shadow_layer(shapes[k], st, k), out / f'sh{si}-{k}.png')
    skin(out, lks, glyph)
    # each backdrop's lockups that read on it: 0 never, 1 without a glow, 2 with any shadow
    masks = []
    for b in bnames:
        box = behind(bds[b](1024, 640))
        m = ''
        for l in lnames:
            c = 0 if (b, l) in WEAK else contrast(mean_colour(lks[l]), box); m += '2' if c >= MIN_GLOW else '1' if c >= MIN_CONTRAST else '0'
        masks.append(m)
    pool = ''.join('1' if st in shadow_pool else '0' for st in styles) + ('1' if 'none' in shadow_pool else '0')
    lines = ['{ generated by scripts/installer-art.py parts: do not edit }',
             f'const ArtBackdrops = {len(bnames)}; ArtLockups = {len(lnames)}; ArtShadows = {len(styles)}; ArtPad = {PAD};',
             f'  ArtGlow = {styles.index("glow")};',
             f"  ArtShadowPool = '{pool}';   {{ one per shadow, then none: 1 in the pool }}",
             f"  ArtLookPool = '{''.join('1' if l in looks else '0' for l in ['classic', 'win95', 'dark', 'vfd', 'vfd green'])}';   {{ classic, win95, dark, vfd, vfd green }}",
             'function ArtMask(B: Integer): String;', 'begin', '  case B of']
    lines += [f"    {i}: Result := '{m}';" for i, m in enumerate(masks)]
    lines += ['  end;', 'end;', 'function ArtLook(B: Integer): Integer;', 'begin', '  case B of']
    lines += [f"    {i}: Result := {LOOK_CODE[family_look(b)]};" for i, b in enumerate(bnames)]
    lines += ['  end;', 'end;', 'function ArtName(B, L, S: Integer): String;', 'begin',
              '  case B of'] + [f"    {i}: Result := '{b}';" for i, b in enumerate(bnames)] + ['  end;', '  case L of']
    lines += [f"    {j}: Result := Result + ' / {l}';" for j, l in enumerate(lnames)] + ['  end;', '  case S of']
    lines += [f"    {si}: Result := Result + ' / {st}';" for si, st in enumerate(styles)] + ["    else Result := Result + ' / none';", '  end;', 'end;']
    (out / 'art.isi').write_text('\n'.join(lines) + '\n')
    total = sum(f.stat().st_size for f in out.glob('*.png'))
    print(f'{out}: {len(bnames)} backdrops, {len(lnames)} lockups, {len(styles)} shadows, {total // 1024} KB of PNG')

def picker(out):
    import json
    out = Path(out); (out / 'picker').mkdir(parents=True, exist_ok=True); d = out / 'picker'
    bds, lks = backdrops(), part_lockups()
    glyph = Image.open(ROOT / 'resources/melo.png').convert('RGBA')
    bnames, lnames = sorted(bds), sorted(lks)
    contrast_table = {}
    for i, b in enumerate(bnames):
        bg = bds[b](1024, 640); save_png(bg, d / f'bd{i:03}.png', 256)
        box = behind(bg)
        contrast_table[b] = [0 if (b, l) in WEAK else round(contrast(mean_colour(lks[l]), box), 2) for l in lnames]
    for j, l in enumerate(lnames):
        im = lks[l].resize((round(lks[l].width * 104 / lks[l].height), 104), Image.LANCZOS); save_png(im, d / f'lk{j:02}.png')
        if l == 'a': shape = im.getchannel('A')
    styles = [st for st in SHADOWS if st != 'none']
    for st in styles: save_png(shadow_layer(shape, st, 1), d / f'sh-{st}.png')
    # each look drawn over a clear canvas, then whole over a backdrop of its era
    art = look_art(bds, lks, glyph)
    for name, era in ERA.items():
        f = name.replace(' ', '-')
        bg = Image.new('RGBA', (1024, 640), (0, 0, 0, 0)); draw_look(name, bg, art); bg.save(d / f'look-{f}.png', optimize=True)
        tb = bds[era](1024, 640).convert('RGBA'); draw_look(name, tb, art)
        tb.convert('RGB').crop((232, 96, 792, 544)).save(d / f'thumb-{f}.png', optimize=True)
    data = {'backdrops': bnames, 'lockups': lnames, 'shadows': styles + ['none'], 'looks': list(ERA),
            'contrast': contrast_table, 'pad': PAD, 'min': MIN_CONTRAST, 'minGlow': MIN_GLOW,
            'eraLook': {b: family_look(b) for b in bnames}}
    html = PICKER_HTML.replace('/*DATA*/null', json.dumps(data))
    (out / 'picker.html').write_text(html)
    print(out / 'picker.html')

PICKER_HTML = r"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>melo installer parts</title>
<style>
 body { margin: 0; background: #16161a; color: #e6e6ea; font: 13px system-ui, sans-serif; }
 header { position: sticky; top: 0; z-index: 5; background: #1c1c22; border-bottom: 1px solid #333; padding: 10px 14px; display: flex; gap: 18px; align-items: flex-start; }
 #stage { position: relative; width: 1024px; height: 640px; transform: scale(0.5); transform-origin: 0 0; }
 #stagebox { width: 512px; height: 320px; overflow: hidden; flex: none; border: 1px solid #333; }
 #stage > * { position: absolute; }
 .side { display: flex; flex-direction: column; gap: 8px; min-width: 300px; }
 button { background: #2870cc; color: #fff; border: 0; border-radius: 5px; padding: 6px 14px; font: inherit; cursor: pointer; }
 button.alt { background: #2a2a32; border: 1px solid #44444f; }
 textarea { width: 100%; height: 120px; background: #0e0e12; color: #cfd; border: 1px solid #333; font: 11px monospace; }
 .flag { color: #ff9a6a; font-weight: 600; }
 .ok { color: #8fd18f; }
 section { padding: 10px 14px; }
 h2 { font-size: 15px; margin: 6px 0 8px; display: flex; gap: 10px; align-items: baseline; }
 h2 span { color: #999; font-weight: 400; font-size: 12px; }
 h2 button { padding: 2px 8px; font-size: 11px; }
 .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
 .tile { background: #222228; border: 2px solid #2870cc; border-radius: 6px; padding: 4px; cursor: pointer; user-select: none; }
 .tile.off { border-color: #33333a; opacity: 0.35; }
 .tile img { width: 100%; display: block; border-radius: 3px; background: #444; }
 .tile .n { font-size: 11px; margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
 .lk img { background: repeating-conic-gradient(#555 0 25%, #333 0 50%) 0 0/16px 16px; height: 48px; object-fit: contain; }
</style></head><body>
<header>
 <div id="stagebox"><div id="stage"></div></div>
 <div class="side">
  <div id="combo"></div>
  <div id="cr"></div>
  <div style="display:flex; gap:8px"><button id="shuffle">Shuffle</button><button id="save" class="alt">Save picks</button></div>
  <textarea id="json" readonly></textarea>
 </div>
</header>
<main id="main"></main>
<script>
const D = /*DATA*/null;
const P = 'picker/';
const on = { backdrops: new Set(D.backdrops), lockups: new Set(D.lockups), shadows: new Set(D.shadows), looks: new Set(D.looks) };
const img = { backdrops: (n, i) => P + 'bd' + String(i).padStart(3, '0') + '.png', lockups: (n, i) => P + 'lk' + String(i).padStart(2, '0') + '.png',
  shadows: n => n === 'none' ? '' : P + 'sh-' + n + '.png', looks: n => P + 'look-' + n.replace(' ', '-') + '.png',
  thumbs: n => P + 'thumb-' + n.replace(' ', '-') + '.png' };
const titles = { backdrops: 'Backdrops', lockups: 'Lockups', shadows: 'Shadows', looks: 'Wizard looks' };
function picks() { return { backdrops: [...on.backdrops], lockups: [...on.lockups], shadows: [...on.shadows], wizards: [...on.looks] }; }
function showJson() { document.getElementById('json').value = JSON.stringify(picks(), null, 1); }
function counts() { for (const k in on) document.getElementById('c-' + k).textContent = on[k].size + ' / ' + (k === 'looks' ? D.looks : D[k]).length; }
function build() {
  const main = document.getElementById('main');
  for (const k of ['backdrops', 'lockups', 'shadows', 'looks']) {
    const list = k === 'looks' ? D.looks : D[k];
    const s = document.createElement('section');
    s.innerHTML = '<h2>' + titles[k] + ' <span id="c-' + k + '"></span><button class="alt" data-all="1">All</button><button class="alt" data-all="0">None</button></h2>';
    const g = document.createElement('div'); g.className = 'grid' + (k === 'lockups' ? ' lk' : '');
    list.forEach((n, i) => {
      const t = document.createElement('div'); t.className = 'tile';
      const src = k === 'looks' ? img.thumbs(n) : img[k](n, i);
      t.innerHTML = (src ? '<img loading="lazy" src="' + src + '">' : '<div style="height:60px"></div>') + '<div class="n">' + n + '</div>';
      t.onclick = () => { on[k].has(n) ? on[k].delete(n) : on[k].add(n); t.classList.toggle('off', !on[k].has(n)); counts(); showJson(); };
      g.appendChild(t);
    });
    s.querySelectorAll('h2 button').forEach(b => b.onclick = () => {
      const all = b.dataset.all === '1'; list.forEach(n => all ? on[k].add(n) : on[k].delete(n));
      g.querySelectorAll('.tile').forEach(t => t.classList.toggle('off', !all)); counts(); showJson(); });
    s.appendChild(g); main.appendChild(s);
  }
  counts(); showJson();
}
const pick = a => a[Math.floor(Math.random() * a.length)];
function shuffle() {
  const B = [...on.backdrops], L = [...on.lockups], S = [...on.shadows], W = [...on.looks];
  const stage = document.getElementById('stage'); stage.innerHTML = '';
  if (!B.length || !L.length || !S.length || !W.length) { document.getElementById('combo').textContent = 'nothing included'; return; }
  let b, l, s, c, tries = 0, ok;
  do {
    b = pick(B); l = pick(L); s = pick(S);
    c = D.contrast[b][D.lockups.indexOf(l)]; ok = c >= (s === 'glow' ? D.minGlow : D.min);
  } while (!ok && ++tries < 400);
  const era = D.eraLook[b]; const w = (era !== 'any' && on.looks.has(era)) ? era : pick(W);
  const bi = D.backdrops.indexOf(b), li = D.lockups.indexOf(l);
  const add = (src, x, y, extra) => { const e = document.createElement('img'); e.src = src; e.style.left = x + 'px'; e.style.top = y + 'px'; if (extra) Object.assign(e.style, extra); stage.appendChild(e); return e; };
  add(img.backdrops(b, bi), 0, 0);
  if (s !== 'none') add(img.shadows(s), 16 - D.pad, 14 - D.pad);
  add(img.lockups(l, li), 16, 14);
  add(img.looks(w), 0, 0);
  document.getElementById('combo').textContent = b + ' · ' + l + ' · ' + s + ' · ' + w;
  const cr = document.getElementById('cr'); cr.textContent = c.toFixed(1) + ':1' + (ok ? '' : ' low contrast'); cr.className = ok ? 'ok' : 'flag';
}
function save() {
  const blob = new Blob([JSON.stringify(picks(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'installer-picks.json'; a.click();
}
document.getElementById('shuffle').onclick = shuffle; document.getElementById('save').onclick = save;
build(); shuffle();
</script></body></html>
"""

LOOKS = {'win95': look_win95, 'dark': look_dark, 'vfd': look_vfd, 'vfd green': look_vfd_green}
def look_for(backdrop, rng):
    # the wizard follows the backdrop's era
    fam = backdrop.split(' ')[0]
    if fam in ('dither', 'halftone', 'blueprint'): return 'win95'
    if fam in ('crt', 'starfield'): return rng.choice(('vfd', 'vfd green'))
    if fam == 'splash': return 'dark'
    return rng.choice(('classic', 'win95', 'dark', 'vfd', 'vfd green'))

if __name__ == '__main__':
    if sys.argv[1:2] == ['wizards'] and len(sys.argv) > 2: wizard_sheet(sys.argv[2])
    elif sys.argv[1:2] == ['parts'] and len(sys.argv) > 3: parts(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
    elif sys.argv[1:2] == ['picker'] and len(sys.argv) > 2: picker(sys.argv[2])
    else: main()
