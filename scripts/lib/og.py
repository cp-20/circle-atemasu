# 撮った絵を、共有画像の下地 (色番号の並び) と、軽い PNG に変える。
# 使い方: python3 -I scripts/lib/og.py <撮った絵のある場所> <public>
import sys
import zlib

from PIL import Image

src, out = sys.argv[1:3]
INK = [(38, 39, 47), (91, 92, 102)]  # style.css の --ink と --ink-2。文字はこの2色で打つ

for name in ('hit', 'miss'):
    image = Image.open(f'{src}/{name}.png').convert('RGB')
    reduced = image.quantize(colors=62, dither=Image.Dither.NONE)
    palette = reduced.getpalette()[:62 * 3]
    colors = INK + [tuple(palette[i:i + 3]) for i in range(0, len(palette), 3)]
    pixels = bytes(v + len(INK) for v in reduced.tobytes())
    data = bytes([len(colors) - 1]) + bytes(v for c in colors for v in c) + pixels
    open(f'{out}/og/{name}.bin', 'wb').write(zlib.compress(data, 9))
Image.open(f'{src}/default.png').convert('RGB').quantize(colors=128, dither=Image.Dither.NONE).save(f'{out}/og/default.png', optimize=True)
Image.open(f'{src}/icon.png').convert('RGB').quantize(colors=64, dither=Image.Dither.NONE).save(f'{out}/apple-touch-icon.png', optimize=True)

# 判子は1色で、濃さだけが違う。色番号ごとに透け方を変えた PNG にする
RED = (210, 48, 30)  # style.css の --red
STEPS = 16
for name in ('hit', 'miss'):
    alpha = Image.open(f'{src}/stamp-{name}.png').convert('RGBA').getchannel('A')
    image = alpha.point([round(v / 255 * (STEPS - 1)) for v in range(256)]).copy()
    image = Image.frombytes('P', image.size, image.tobytes())
    image.putpalette([c for _ in range(STEPS) for c in RED])
    image.save(f'{out}/stamps/{name}.png', optimize=True, bits=4, transparency=bytes(round(i / (STEPS - 1) * 255) for i in range(STEPS)))
