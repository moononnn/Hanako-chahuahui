"""Build eight original generated bubble skins; Pillow is build-time only.
Initial: python scripts/build-bubble-gallery.py --sources .tmp/bubble-gallery-sources.json
Rebuild: python scripts/build-bubble-gallery.py [--only rabbit]
No network, model requests, or production chat access.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageEnhance

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'ui/assets/illustrated-bubbles'
PAD = 24
# Coordinates refer to the alpha-cropped, 768px-wide generated artwork.
# Keep decorative pixels wholly inside a fixed corner; only the plain edge may stretch.
SKINS = {
 'rabbit': dict(slices=[218,340,145,145], anchor='tr', top=27, bottom=15, ink='#735044', masks=[(443,5,528,111),(680,60,768,202)], face=(524,45,679,169)),
 'capybara': dict(slices=[205,320,116,145], anchor='tr', top=26, bottom=15, ink='#705341', masks=[(594,0,685,48)], face=(535,50,738,165)),
 'jellyfish': dict(slices=[270,310,150,145], anchor='tr', top=29, bottom=15, ink='#695476', masks=[(663,151,768,268)], face=(525,43,725,146)),
 'chick': dict(slices=[205,320,117,145], anchor='tr', top=26, bottom=15, ink='#7b5c31', masks=[(514,60,569,143),(693,70,768,149)], face=(565,25,699,135)),
 'cloud': dict(slices=[112,205,115,205], anchor='br', top=15, bottom=18, ink='#526e83', masks=[(642,246,758,312)]),
 'letter': dict(slices=[90,150,84,155], anchor='tl', top=15, bottom=15, ink='#795944', masks=[(0,0,125,44)]),
 'pixel': dict(slices=[52,175,67,105], anchor='br', top=13, bottom=17, ink='#576747', masks=[(692,137,768,189)], glow=True),
 'aquarium': dict(slices=[52,180,69,135], anchor='br', top=13, bottom=18, ink='#45736e', masks=[(683,124,748,174)]),
 # 2026-12-17 新补四款（森系/纸船/手作/像素）：原画来自生图，透底自带 alpha。
 # 坐标按 normalize 后 768 宽的图量；装饰全留在角里，中段留给九切片拉伸。
 # top/bottom 是正文留白：四款原画偏矮，留太大上下就空得明显（她反馈），收小。
 # 动效改走壁纸那套（她反馈 warp 硬、生硬）：底图不再变形，只叠柔光呼吸/飘粒/星闪，由公式逐帧烘焙。
 'mossdeer': dict(slices=[120,150,70,120], anchor='tr', top=20, bottom=10, ink='#5d5a3d', unit=0.22,
  fx=dict(frames=60, glows=[
   dict(x=730,y=88,r=32,color='#ffbe55',start=0.05,span=0.5,alpha=0.55),
   dict(x=706,y=14,r=25,color='#8fd16b',start=0.3,span=0.42,alpha=0.38),
  ], motes=[
   dict(x=724,y=92,dx=-4,dy=-28,r=5.8,color='#ffc55c',start=0.02,span=0.46,sway=4,phase=0.0,alpha=0.95),
   dict(x=742,y=104,dx=-5,dy=-24,r=5.2,color='#ffc55c',start=0.14,span=0.4,sway=3,phase=1.2,alpha=0.9),
   dict(x=704,y=78,dx=-7,dy=-22,r=5.6,color='#a5dc7b',start=0.22,span=0.42,sway=4,phase=2.1,alpha=0.9),
   dict(x=692,y=24,dx=3,dy=-15,r=5.2,color='#a5dc7b',start=0.12,span=0.36,sway=2,phase=0.6,alpha=0.85),
   dict(x=712,y=100,dx=5,dy=-20,r=4.6,color='#ffc55c',start=0.3,span=0.38,sway=3,phase=3.0,alpha=0.9),
  ], stars=[
   dict(x=748,y=92,r=17,color='#ffd76e',start=0.24,span=0.2,alpha=0.95,rot=0.8),
  ])),
 'paperduck': dict(slices=[70,180,105,130], anchor='br', top=13, bottom=10, ink='#46657a', unit=0.22,
  fx=dict(frames=60, glows=[
   dict(x=624,y=210,r=27,color='#7cc8f0',start=0.05,span=0.5,alpha=0.42),
   dict(x=704,y=216,r=23,color='#7cc8f0',start=0.25,span=0.45,alpha=0.32),
  ], motes=[
   dict(x=612,y=206,dx=-2,dy=-30,r=4.6,color='#8ed6f7',start=0.02,span=0.42,sway=2,phase=0.2,alpha=0.9),
   dict(x=628,y=212,dx=2,dy=-34,r=5.6,color='#8ed6f7',start=0.15,span=0.45,sway=2,phase=1.1,alpha=0.9),
   dict(x=645,y=208,dx=-1,dy=-28,r=4.2,color='#8ed6f7',start=0.28,span=0.4,sway=2,phase=2.3,alpha=0.85),
   dict(x=700,y=214,dx=3,dy=-26,r=4.8,color='#8ed6f7',start=0.1,span=0.4,sway=2,phase=0.8,alpha=0.85),
   dict(x=720,y=220,dx=-2,dy=-22,r=4.2,color='#8ed6f7',start=0.34,span=0.36,sway=2,phase=1.6,alpha=0.8),
  ], stars=[
   dict(x=612,y=196,r=11,color='#bfe8ff',start=0.3,span=0.18,alpha=0.95,rot=0.6),
   dict(x=714,y=224,r=10,color='#bfe8ff',start=0.55,span=0.16,alpha=0.9,rot=0.5),
  ])),
 'patchbear': dict(slices=[120,125,184,205], anchor='bl', top=14, bottom=12, ink='#6a5238',
  fx=dict(frames=60, glows=[
   dict(x=160,y=279,r=32,color='#ffb54a',start=0.04,span=0.5,alpha=0.62),
   dict(x=32,y=180,r=25,color='#ffcf8a',start=0.2,span=0.38,alpha=0.34),
   dict(x=112,y=175,r=25,color='#ffcf8a',start=0.3,span=0.36,alpha=0.34),
  ], motes=[
   dict(x=154,y=270,dx=-3,dy=-22,r=6.0,color='#ffc55c',start=0.04,span=0.4,sway=2,phase=0.4,alpha=0.95),
   dict(x=168,y=268,dx=4,dy=-18,r=5.4,color='#ffc55c',start=0.18,span=0.38,sway=2,phase=1.5,alpha=0.9),
   dict(x=56,y=196,dx=2,dy=-14,r=4.4,color='#ffc55c',start=0.24,span=0.3,sway=2,phase=2.2,alpha=0.85),
   dict(x=110,y=190,dx=-3,dy=-12,r=4.4,color='#ffc55c',start=0.36,span=0.28,sway=2,phase=0.9,alpha=0.85),
  ], stars=[
   dict(x=160,y=280,r=21,color='#ffd76e',start=0.24,span=0.2,alpha=1.0,rot=0.8),
   dict(x=32,y=178,r=11,color='#ffd76e',start=0.5,span=0.16,alpha=0.9,rot=0.4),
  ])),
 'pixelcat': dict(slices=[45,165,135,45], anchor='br', top=13, bottom=11, ink='#5a4634', face=(612,200,694,246),
  fx=dict(frames=60, glows=[
   dict(x=676,y=176,r=17,color='#ffa94a',start=0.05,span=0.45,alpha=0.32),
   dict(x=718,y=242,r=20,color='#ffa94a',start=0.2,span=0.45,alpha=0.34),
  ], motes=[
   dict(x=704,y=176,dx=2,dy=-10,r=3.6,color='#ffc05a',start=0.08,span=0.34,sway=2,phase=0.5,alpha=0.9,pixel=True),
   dict(x=730,y=232,dx=-2,dy=-14,r=3.8,color='#ffc05a',start=0.25,span=0.36,sway=2,phase=1.3,alpha=0.85,pixel=True),
   dict(x=700,y=250,dx=1,dy=-16,r=3.4,color='#66c8f2',start=0.4,span=0.3,sway=2,phase=2.0,alpha=0.8,pixel=True),
  ], pixels=[
   dict(x=724,y=206,r=12,color='#ffd15c',start=0.18,span=0.2,alpha=0.95),
   dict(x=676,y=176,r=10,color='#7fd4ff',start=0.46,span=0.18,alpha=0.9),
   dict(x=700,y=252,r=8.5,color='#ffb04a',start=0.65,span=0.16,alpha=0.9),
  ])),
 # 2026-12-17 第二批五款（花朵/薄荷/纸船/手作）：原画来自生图，排布按同批规则重排过。
 # 装饰分别占两个对角，九切片按空档切；lilybird / mintlime 中间补了一段平直空白，防止两角装饰在纵向重叠。
 'silldaisy': dict(slices=[78,136,166,110], anchor='br', top=13, bottom=13, ink='#6b5233', unit=0.17,
  fx=dict(frames=60, glows=[
   dict(x=692,y=137,r=26,color='#ffc85a',start=0.04,span=0.5,alpha=0.42),
   dict(x=735,y=163,r=23,color='#ffd067',start=0.22,span=0.46,alpha=0.38),
  ], motes=[
   dict(x=668,y=122,dx=-3,dy=-26,r=4.8,color='#ffd163',start=0.02,span=0.42,sway=2,phase=0.4,alpha=0.95),
   dict(x=710,y=112,dx=2,dy=-28,r=5.2,color='#ffd163',start=0.14,span=0.44,sway=2,phase=1.2,alpha=0.92),
   dict(x=748,y=125,dx=3,dy=-24,r=4.4,color='#ffd980',start=0.26,span=0.4,sway=2,phase=2.1,alpha=0.9),
   dict(x=722,y=150,dx=-2,dy=-22,r=4.2,color='#ffc85a',start=0.34,span=0.38,sway=2,phase=0.9,alpha=0.88),
  ], stars=[
   dict(x=700,y=108,r=14,color='#ffe28a',start=0.24,span=0.2,alpha=0.95,rot=0.8),
   dict(x=752,y=145,r=10,color='#ffe28a',start=0.52,span=0.16,alpha=0.9,rot=0.5),
  ])),
 'lilybird': dict(slices=[152,150,158,150], anchor='br', top=15, bottom=12, ink='#52633f', unit=0.155,
  fx=dict(frames=60, glows=[
   dict(x=744,y=222,r=26,color='#ffe08a',start=0.05,span=0.48,alpha=0.42),
   dict(x=648,y=305,r=22,color='#ffe08a',start=0.26,span=0.44,alpha=0.34),
  ], motes=[
   dict(x=724,y=238,dx=-2,dy=-26,r=4.8,color='#ffe08a',start=0.02,span=0.42,sway=2,phase=0.3,alpha=0.92),
   dict(x=748,y=264,dx=2,dy=-26,r=5.0,color='#d7e58c',start=0.16,span=0.42,sway=2,phase=1.4,alpha=0.9),
   dict(x=640,y=300,dx=-2,dy=-22,r=4.4,color='#ffe08a',start=0.28,span=0.38,sway=2,phase=2.2,alpha=0.88),
   dict(x=658,y=318,dx=1,dy=-18,r=4.0,color='#d7e58c',start=0.36,span=0.36,sway=2,phase=0.7,alpha=0.85),
  ], stars=[
   dict(x=742,y=205,r=14,color='#fff0b8',start=0.24,span=0.2,alpha=0.95,rot=0.7),
   dict(x=648,y=286,r=10,color='#fff0b8',start=0.54,span=0.16,alpha=0.9,rot=0.5),
  ])),
 'mintlime': dict(slices=[128,130,142,140], anchor='br', top=15, bottom=13, ink='#2f5d55', unit=0.17,
  fx=dict(frames=60, glows=[
   dict(x=722,y=228,r=28,color='#8fe0a8',start=0.04,span=0.5,alpha=0.42),
   dict(x=700,y=168,r=22,color='#7fd8c0',start=0.26,span=0.44,alpha=0.36),
  ], motes=[
   dict(x=706,y=232,dx=-2,dy=-30,r=4.2,color='#7fd8c0',start=0.02,span=0.42,sway=2,phase=0.2,alpha=0.92),
   dict(x=728,y=238,dx=2,dy=-34,r=4.6,color='#7fd8c0',start=0.14,span=0.44,sway=2,phase=1.1,alpha=0.9),
   dict(x=744,y=214,dx=1,dy=-26,r=3.8,color='#bfe98a',start=0.26,span=0.4,sway=2,phase=2.0,alpha=0.88),
   dict(x=700,y=196,dx=-1,dy=-28,r=4.0,color='#8fe0a8',start=0.36,span=0.36,sway=2,phase=0.8,alpha=0.86),
  ], stars=[
   dict(x=748,y=186,r=12,color='#d8f59a',start=0.22,span=0.2,alpha=0.95,rot=0.6),
   dict(x=688,y=224,r=10,color='#b8efd9',start=0.5,span=0.16,alpha=0.9,rot=0.5),
  ])),
 'mintchime': dict(slices=[144,130,106,112], anchor='tr', top=14, bottom=13, ink='#3f6357', unit=0.2,
  fx=dict(frames=60, glows=[
   dict(x=690,y=60,r=25,color='#9fe6d8',start=0.04,span=0.48,alpha=0.42),
   dict(x=688,y=116,r=16,color='#b9efc9',start=0.28,span=0.4,alpha=0.36),
  ], motes=[
   dict(x=672,y=72,dx=-2,dy=-16,r=4.0,color='#a8e8d8',start=0.02,span=0.4,sway=2,phase=0.3,alpha=0.9),
   dict(x=708,y=58,dx=2,dy=-14,r=3.8,color='#9fe0a0',start=0.14,span=0.38,sway=2,phase=1.2,alpha=0.88),
   dict(x=704,y=122,dx=1,dy=-20,r=3.6,color='#a8e8d8',start=0.28,span=0.38,sway=2,phase=2.1,alpha=0.86),
   dict(x=716,y=92,dx=1,dy=-14,r=3.4,color='#d8f5c8',start=0.36,span=0.34,sway=1.5,phase=0.7,alpha=0.85),
  ], stars=[
   dict(x=692,y=48,r=13,color='#d8f8ee',start=0.2,span=0.2,alpha=0.95,rot=0.7),
   dict(x=688,y=104,r=9,color='#d8f8ee',start=0.52,span=0.16,alpha=0.9,rot=0.5),
  ])),
 'crochetflower': dict(slices=[108,165,138,115], anchor='br', top=13, bottom=13, ink='#695238', unit=0.17,
  fx=dict(frames=60, glows=[
   dict(x=690,y=212,r=26,color='#ffb54a',start=0.04,span=0.48,alpha=0.55),
   dict(x=730,y=172,r=23,color='#ffc85c',start=0.24,span=0.42,alpha=0.4),
  ], motes=[
   dict(x=670,y=204,dx=-2,dy=-24,r=4.8,color='#ffc55c',start=0.02,span=0.4,sway=2,phase=0.4,alpha=0.94),
   dict(x=712,y=194,dx=2,dy=-22,r=4.4,color='#ffd58a',start=0.14,span=0.38,sway=2,phase=1.4,alpha=0.9),
   dict(x=742,y=162,dx=1,dy=-20,r=4.2,color='#ffd58a',start=0.26,span=0.38,sway=2,phase=2.2,alpha=0.9),
   dict(x=686,y=176,dx=-2,dy=-24,r=4.0,color='#ffc55c',start=0.36,span=0.36,sway=2,phase=0.8,alpha=0.86),
  ], stars=[
   dict(x=744,y=150,r=13,color='#ffd76e',start=0.22,span=0.2,alpha=0.95,rot=0.8),
   dict(x=648,y=202,r=10,color='#ffd76e',start=0.52,span=0.16,alpha=0.9,rot=0.5),
  ])),
}

def normalize(source):
 im = Image.open(source).convert('RGBA')
 alpha = im.getchannel('A')
 if alpha.getextrema()[0] == 255:
  raise ValueError('Expected genuine transparent source, not an opaque backdrop')
 bbox = alpha.point(lambda v: 255 if v > 40 else 0).getbbox()
 if not bbox: raise ValueError('Empty artwork')
 im = im.crop(bbox)
 return im.resize((768, round(im.height * 768 / im.width)), Image.Resampling.LANCZOS)

def pulse(t):
 return math.sin(math.pi*t/2.6)**2 if 0 < t < 2.6 else 0

def visible(im):
 bg = Image.new('RGBA', im.size, '#fff9ef'); bg.alpha_composite(im.convert('RGBA'))
 return bg.convert('RGB')

def save_still(im, path):
 im.save(path, 'WEBP', quality=92, method=6)

def _fx_rgb(hexstr):
 h = hexstr.lstrip('#')
 return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def _fx_halo(radius, rgb, power=1.5):
 n = max(2, int(round(radius * 2)))
 img = Image.new('L', (n, n), 0)
 px = img.load(); c = n / 2
 for y in range(n):
  dy = (y + 0.5 - c) / c
  for x in range(n):
   d = math.hypot((x + 0.5 - c) / c, dy)
   if d < 1: px[x, y] = int(255 * ((1 - d) ** power))
 out = Image.new('RGBA', (n, n), rgb + (0,))
 out.putalpha(img)
 return out

def _fx_frames(tile, fx, local):
 '''壁纸式轻动效：底图不动，叠柔光呼吸/飘粒/星闪。全用时间函数算，首尾归零。'''
 total = int(fx.get('frames', 60))
 cache = {}
 def sprite(radius, rgb):
  key = (max(1, int(round(radius))), rgb)
  if key not in cache: cache[key] = _fx_halo(key[0], rgb)
  return cache[key]
 def tinted(sp, a):
  if a >= 0.998: return sp
  lut = [int(v * a + 0.5) for v in range(256)]
  out = sp.copy(); out.putalpha(sp.getchannel('A').point(lut))
  return out
 def stamp(ov, sp, cx, cy):
  x = int(round(cx - sp.width / 2)); y = int(round(cy - sp.height / 2))
  x0, y0 = max(0, x), max(0, y)
  x1, y1 = min(ov.width, x + sp.width), min(ov.height, y + sp.height)
  if x1 <= x0 or y1 <= y0: return
  ov.alpha_composite(sp.crop((x0 - x, y0 - y, x0 - x + x1 - x0, y0 - y + y1 - y0)), dest=(x0, y0))
 def wave(c, start, span):
  u = (c - start) / span
  if u <= 0 or u >= 1: return None
  return u, math.sin(math.pi * u) ** 2
 frames = []
 for i in range(total):
  c = i / total
  ov = Image.new('RGBA', tile.size, (0, 0, 0, 0))
  draw = ImageDraw.Draw(ov)
  for g in fx.get('glows', []):
   got = wave(c, g.get('start', 0.05), g.get('span', 0.45))
   if not got: continue
   u, a = got
   x, y = local((g['x'], g['y']))
   r = g.get('r', 20) * (0.82 + 0.28 * a)
   stamp(ov, tinted(sprite(r, _fx_rgb(g.get('color', '#fff3d0'))), a * g.get('alpha', 0.25)), x, y)
  for m in fx.get('motes', []):
   got = wave(c, m.get('start', 0.05), m.get('span', 0.42))
   if not got: continue
   u, a = got
   x, y = local((m['x'], m['y']))
   e = u * u * (3 - 2 * u)
   px = x + m.get('dx', 0) * e + m.get('sway', 3) * math.sin(2 * math.pi * u + m.get('phase', 0))
   py = y + m.get('dy', -20) * e
   alpha = a * m.get('alpha', 0.85)
   r = m.get('r', 3) * (0.55 + 0.65 * a)
   if m.get('pixel'):
    s = max(1, int(round(r)))
    draw.rectangle((round(px) - s, round(py) - s, round(px) + s, round(py) + s), fill=_fx_rgb(m.get('color', '#fff0c8')) + (int(255 * min(1.0, alpha)),))
   else:
    stamp(ov, tinted(sprite(r * 2.3, _fx_rgb(m.get('color', '#fff3d0'))), alpha), px, py)
    rr = max(1, int(round(r * 0.62)))
    draw.ellipse((round(px) - rr, round(py) - rr, round(px) + rr, round(py) + rr), fill=_fx_rgb(m.get('color', '#fff3d0')) + (int(255 * min(1.0, alpha)),))
  for st in fx.get('stars', []):
   got = wave(c, st.get('start', 0.2), st.get('span', 0.2))
   if not got: continue
   u, a = got
   x, y = local((st['x'], st['y']))
   r = st.get('r', 12) * (0.25 + 0.75 * a)
   col = _fx_rgb(st.get('color', '#fff8e0'))
   alpha = st.get('alpha', 0.9) * a
   stamp(ov, tinted(sprite(r * 2.4, col), min(1.0, alpha * 0.5)), x, y)
   rot = (u - 0.5) * st.get('rot', 0.6)
   pts = [(x + math.cos(ang + rot) * rr, y + math.sin(ang + rot) * rr)
          for ang, rr in [(math.pi / 2, r), (0, r * 0.16), (-math.pi / 2, r), (math.pi, r * 0.16)]]
   draw.polygon(pts, fill=col + (int(255 * min(1.0, alpha)),))
  for pw in fx.get('pixels', []):
   got = wave(c, pw.get('start', 0.3), pw.get('span', 0.18))
   if not got: continue
   u, a = got
   x, y = local((pw['x'], pw['y']))
   r = pw.get('r', 7) * (0.4 + 0.6 * a)
   step = max(0.0, round(a * pw.get('alpha', 0.9) * 3) / 3)
   if step <= 0: continue
   cell = max(1, int(round(r / 2)))
   cx, cy = int(round(x)), int(round(y))
   col = _fx_rgb(pw.get('color', '#ffe9b0')) + (int(255 * step),)
   draw.rectangle((cx - 2 * cell, cy - cell // 2, cx + 2 * cell, cy + cell - cell // 2), fill=col)
   draw.rectangle((cx - cell // 2, cy - 2 * cell, cx - cell // 2 + cell, cy + 2 * cell), fill=col)
  frames.append(Image.alpha_composite(tile, ov))
 return frames

def build(name, spec, source):
 original = DEST / f'art-{name}.webp'
 art = normalize(source) if source else Image.open(original).convert('RGBA')
 if source: save_still(art, original)
 w,h = art.size; top,right,bottom,left = spec['slices']; anchor = spec['anchor']
 assert top+bottom < h and left+right < w
 tw = left if anchor.endswith('l') else right
 th = top if anchor.startswith('t') else bottom
 x0 = 0 if anchor.endswith('l') else w-tw
 y0 = 0 if anchor.startswith('t') else h-th
 tile = Image.new('RGBA',(tw+PAD*2,th+PAD*2))
 tile.paste(art.crop((x0,y0,x0+tw,y0+th)),(PAD,PAD))
 base = art.copy(); base.paste((0,0,0,0),(x0,y0,x0+tw,y0+th))
 save_still(base, DEST/f'art-{name}-base.webp')
 mask = Image.new('L',tile.size); draw=ImageDraw.Draw(mask)
 local = lambda box: tuple(c+PAD-(x0 if i%2==0 else y0) for i,c in enumerate(box))
 for box in spec.get('masks', []): draw.rectangle(local(box),fill=255)
 if spec.get('face'): draw.rectangle(local(spec['face']),fill=0)
 # Frame joints remain exact, independently of the animated part mask.
 if anchor.startswith('t'): draw.rectangle((0,PAD+th-8,tile.width,tile.height),fill=0)
 else: draw.rectangle((0,0,tile.width,PAD+8),fill=0)
 if anchor.endswith('r'): draw.rectangle((0,0,PAD+8,tile.height),fill=0)
 else: draw.rectangle((PAD+tw-8,0,tile.width,tile.height),fill=0)
 def frame(t):
  amount = pulse(t)
  if not amount: return tile.copy()
  if spec.get('glow'):
   moved = ImageEnhance.Brightness(tile).enhance(1+.5*amount)
  else:
   mesh=[]
   def sample(x,y):
    u,v=x-PAD+x0,y-PAD+y0
    dx=dy=0.
    for i,(a,b,c,d) in enumerate(spec['masks']):
     cx,cy=(a+c)/2,(b+d)/2
     radius=math.hypot((u-cx)/max(1,(c-a)/2),(v-cy)/max(1,(d-b)/2))
     weight=max(0,1-radius)**.5
     dx += 16*amount*math.sin(2*math.pi*t/1.3+i)*weight
     dy += 11*amount*math.sin(2*math.pi*t/1.8+i)*weight
    return x+dx,y+dy
   for y in range(0,tile.height,5):
    for x in range(0,tile.width,5):
     ex,ey=min(x+5,tile.width),min(y+5,tile.height)
     mesh.append(((x,y,ex,ey),tuple(v for p in [sample(x,y),sample(x,ey),sample(ex,ey),sample(ex,y)] for v in p)))
   moved=tile.transform(tile.size,Image.Transform.MESH,mesh,Image.Resampling.BICUBIC)
  return Image.composite(moved,tile,mask)
 size=(math.ceil(tile.width/2),math.ceil(tile.height/2))
 if spec.get('fx'):
  # 60 帧 @ 20fps 一轮 3 秒，首尾归零、无缝循环（仍保留静态角作减少动态）
  frames=[f.resize(size,Image.Resampling.LANCZOS) for f in _fx_frames(tile,spec['fx'],local)]
  durations=[50]*len(frames)
 else:
  frames=[frame(i/12).resize(size,Image.Resampling.LANCZOS) for i in range(33)]
  frames[-1]=frames[0].copy()
  durations=[83]*32+[5344]
 still=DEST/f'art-{name}-still.webp'; motion=DEST/f'art-{name}-motion.webp'
 save_still(frames[0], still)
 frames[0].save(motion,save_all=True,append_images=frames[1:],duration=durations,loop=0,lossless=True,method=4)
 with Image.open(motion) as check:
  first=visible(check); assert ImageChops.difference(first,visible(frames[0])).getbbox() is None
  changes={.11:0,.15:0}
  for i in range(1,check.n_frames):
   check.seek(i)
   current=visible(check)
   if spec.get('face'):
    a,b,c,d=local(spec['face']); face=(math.ceil((a+6)/2),math.ceil((b+6)/2),math.floor((c-6)/2),math.floor((d-6)/2))
    assert ImageChops.difference(current.crop(face),first.crop(face)).getbbox() is None, f'{name}: expression moved'
   for unit in changes:
    view=(max(1,round(tile.width*unit)),max(1,round(tile.height*unit)))
    delta=ImageChops.difference(current.resize(view),first.resize(view))
    changes[unit]=max(changes[unit],sum(max(p)>3 for p in getattr(delta,'get_flattened_data',delta.getdata)()))
  assert min(changes.values())>=8, f'{name}: local motion too faint ({changes})'
  count=check.n_frames
 return dict(name=name,id=f'art-{name}',size=[w,h],slices=spec['slices'],anchor=anchor,corner=[tw,th],raster=list(size),frames=count,changedByUnit=changes,changedPixels=max(changes.values()),sourceSha256=hashlib.sha256(original.read_bytes()).hexdigest())

def css():
 lines=['/* Generated by scripts/build-bubble-gallery.py. Original illustration pixels, not CSS-drawn mascots. */']
 for name,s in SKINS.items():
  t,r,b,l=s['slices'];tw=l if s['anchor'].endswith('l') else r;th=t if s['anchor'].startswith('t') else b
  for side in ['me','ta']:
   horizontal=s['anchor'][1]; horizontal=('l' if horizontal=='r' else 'r') if side=='me' else horizontal
   edges=dict(top='auto',right='auto',bottom='auto',left='auto'); edges['top' if s['anchor'][0]=='t' else 'bottom']='calc(-24px * var(--art-unit))';edges['left' if horizontal=='l' else 'right']='calc(-24px * var(--art-unit))'
   lines.append(f'[data-{side}-skin="art-{name}"] {{\n  --skin-{side}-bg: var(--bubble-{side}-bg, {"#e8f1e9" if side=="me" else "#fffaf2"}); --skin-{side}-border-color: transparent; --skin-{side}-shadow: none; --skin-{side}-fg: {s["ink"]};\n}}')
   selector=f'[data-{side}-skin="art-{name}"] .row.{side} .bubble, .skin-sample-bubble[data-{side}-skin="art-{name}"].{side}'
   lines.append(selector+' { '+f'--art-base: url("illustrated-bubbles/art-{name}-base.webp"); --art-motion: url("illustrated-bubbles/art-{name}-motion.webp"); --art-still: url("illustrated-bubbles/art-{name}-still.webp"); --art-t: {t}; --art-r: {r}; --art-b: {b}; --art-l: {l}; --art-w: {tw}; --art-h: {th}; --art-slices: {t} {r} {b} {l}; --art-text-top: {s["top"]}px; --art-text-bottom: {s["bottom"]}px; --art-photo-left: {r if side=="me" else l}; --art-photo-right: {l if side=="me" else r}; --art-ink: {s["ink"]}; --art-flip: {"-1" if side=="me" else "1"}; '+ ' '.join(f'--art-corner-{k}: {v};' for k,v in edges.items())+' }')
 scope=':is([data-me-skin^="art-"] .row.me .bubble, [data-ta-skin^="art-"] .row.ta .bubble, .skin-sample-bubble[data-me-skin^="art-"].me, .skin-sample-bubble[data-ta-skin^="art-"].ta)'
 guard=':not(.voice-transcript, .is-recalled, :has(.sticker, video, audio))'
 q=scope+guard
 lines.extend([
 '[data-me-skin^="art-"], [data-ta-skin^="art-"] { --art-unit: .15; }',
 '.skin-sample-bubble[data-me-skin^="art-"], .skin-sample-bubble[data-ta-skin^="art-"] { --art-unit: .10; }',
 q+' { position: relative; isolation: isolate; overflow: visible; background: transparent !important; border: 0; box-shadow: none !important; color: var(--art-ink); padding: var(--art-text-top) 16px var(--art-text-bottom); min-inline-size: calc((var(--art-l) + var(--art-r)) * var(--art-unit) * 1px + 6px); animation: none !important; }',
 q+'.bubble.ill-tight { --art-unit: .11; padding: max(12px, calc(var(--art-text-top) * .76)) 12px max(12px, calc(var(--art-text-bottom) * .8)); min-inline-size: calc((var(--art-l) + var(--art-r)) * var(--art-unit) * 1px + 4px); }',
 q+'::before { content: ""; position: absolute; inset: 0; display: block; pointer-events: none; z-index: -2; background: transparent; border-style: solid; border-color: transparent; border-width: calc(var(--art-t) * var(--art-unit) * 1px) calc(var(--art-r) * var(--art-unit) * 1px) calc(var(--art-b) * var(--art-unit) * 1px) calc(var(--art-l) * var(--art-unit) * 1px); border-image-source: var(--art-base); border-image-slice: var(--art-slices) fill; border-image-width: 1; transform: scaleX(var(--art-flip)); animation: none !important; box-shadow: none; filter: none; }',
 q+'::after { content: ""; position: absolute; display: block; pointer-events: none; z-index: -1; top: var(--art-corner-top); right: var(--art-corner-right); bottom: var(--art-corner-bottom); left: var(--art-corner-left); width: calc((var(--art-w) + 48) * var(--art-unit) * 1px); height: calc((var(--art-h) + 48) * var(--art-unit) * 1px); background: var(--art-frame, var(--art-motion)) center / 100% 100% no-repeat; border: 0; border-radius: 0; transform: scaleX(var(--art-flip)); animation: none !important; box-shadow: none; filter: none; }',
 q+'.skin-sample-bubble { padding: max(12px, calc(var(--art-text-top) * .8)) 12px 14px; min-inline-size: min(58px, 100%); max-inline-size: 100%; box-sizing: border-box; }',
 q+':has(.message-image, .ch-img) { padding-right: max(16px, calc(var(--art-photo-right) * var(--art-unit) * 1px)); padding-left: max(16px, calc(var(--art-photo-left) * var(--art-unit) * 1px)); padding-bottom: max(var(--art-text-bottom), calc(var(--art-b) * var(--art-unit) * 1px)); }',
 '@media (prefers-reduced-motion: reduce) { '+q+' { --art-frame: var(--art-still); } }',
 ])
 for name,s in SKINS.items():
  if s.get('unit'):
   u=s['unit']; su=round(u*.8,3)
   lines.append(f'[data-me-skin="art-{name}"], [data-ta-skin="art-{name}"] {{ --art-unit: {u}; }}')
   lines.append(f'.skin-sample-bubble[data-me-skin="art-{name}"], .skin-sample-bubble[data-ta-skin="art-{name}"] {{ --art-unit: {su}; }}')
 return '\n\n'.join(lines)+'\n'

def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--sources',type=Path);parser.add_argument('--only',choices=list(SKINS));args=parser.parse_args()
 DEST.mkdir(parents=True,exist_ok=True)
 sources=json.loads(args.sources.read_text(encoding='utf8')) if args.sources else {}
 old={r['name']:r for r in json.loads((DEST/'art-manifest.json').read_text())} if (DEST/'art-manifest.json').exists() else {}
 for name,s in SKINS.items():
  if args.only and name!=args.only: continue
  old[name]=build(name,s,sources.get(name));print(json.dumps(old[name]))
 (DEST/'art-manifest.json').write_text(json.dumps([old[n] for n in SKINS if n in old],indent=2),encoding='utf8')
 (DEST.parent/'bubble-gallery.css').write_text(css(),encoding='utf8')
if __name__=='__main__':main()
