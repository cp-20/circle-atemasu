# DotGothic16 の字を16×16の点に戻し、共有画像を描くときに読む表を書く。
# 使い方: python3 -I scripts/lib/glyphs.py <DotGothic16-Regular.ttf> <出力先>
# 形: [字の数 u16] に続けて、1字ごとに [符号 u16, 送り幅 u8, 点の行 u16 × 16]。zlib で縮める。
import struct
import sys
import zlib

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

src, out = sys.argv[1:3]
font = ImageFont.truetype(src, 16)
TOP = 4  # 16行の枠が始まる位置
rows = []
for code in sorted(TTFont(src).getBestCmap()):
    if code > 0xFFFF or code < 0x20:
        continue
    ch = chr(code)
    image = Image.new('1', (16, 24), 0)
    draw = ImageDraw.Draw(image)
    draw.fontmode = '1'
    draw.text((0, 0), ch, font=font, fill=1)
    width = round(font.getlength(ch))
    if width not in (8, 16):
        continue
    bits = [sum(1 << (15 - x) for x in range(16) if image.getpixel((x, y))) for y in range(TOP, TOP + 16)]
    rows.append(struct.pack('>HB16H', code, width, *bits))
data = zlib.compress(struct.pack('>H', len(rows)) + b''.join(rows), 9)
open(out, 'wb').write(data)
print(f'{len(rows)}字 / {len(data) / 1024:.0f}KB')
