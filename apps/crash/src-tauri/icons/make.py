"""noshi's icons, drawn from its mark: the brand's n (web/brand/icon_n_black.svg), white on a black tile.

  python3 make.py       (writes icon.svg and the PNG, ICNS and ICO files beside it; needs Pillow, and iconutil for
                         the ICNS, which macOS has)

The drawing is this file: change a number here and run it again, rather than editing the pictures.
"""
import os
import subprocess
import tempfile

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
TILE, INK = (0, 0, 0), (255, 255, 255)
# On a 1024 grid, as macOS draws app icons: a rounded square with room round it. The brand's tile is the whole
# 1024 square with corners of 230.4, so here it is scaled into the 824 square, corners and all.
SQUARE = 824
SCALE = SQUARE / 1024
CORNER = 230.4 * SCALE
# The n in its own units (the brand's path, web/brand/tools/make.mjs): 600 wide and 606 tall with its arch's
# overshoot, so square on the x-height; baseline at y = 0. The brand centres it on the full tile 1.12 times its size;
# here that is brought into the square with the tile.
N_WIDTH, N_HEIGHT = 600, 606
N_X, N_Y, N_SCALE = 100 + (1024 - N_WIDTH * 1.12) / 2 * SCALE, 100 + 851.4 * SCALE, 1.12 * SCALE
ARCH, INNER, FOOT, STEM = 170, 50, 30, 120  # the arch's outer and inner corners, a foot's corners, a stem's width
N_PATH = ('M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L430 -486 A50 50 0 0 1 480 -436 '
          'L480 -30 A30 30 0 0 0 510 0 L570 0 A30 30 0 0 0 600 -30 L600 -436 A170 170 0 0 0 430 -606 L170 -606 '
          'A170 170 0 0 0 0 -436 L0 -30 A30 30 0 0 0 30 0 Z')


def draw(size):
    """The icon at `size` pixels, drawn four times larger and brought down, so its edges are smooth."""
    big = 1024 * 4
    k = big / 1024
    im = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    edge = (1024 - SQUARE) / 2
    d.rounded_rectangle([edge * k, edge * k, (1024 - edge) * k, (1024 - edge) * k], radius=CORNER * k, fill=TILE)

    s = N_SCALE * k

    def box(x0, y0, x1, y1):
        """A rectangle in the n's units, in this picture's pixels."""
        return [N_X * k + x0 * s, N_Y * k + y0 * s, N_X * k + x1 * s, N_Y * k + y1 * s]

    # the arch (round on top), the two stems (round at the foot), then the tile's black back inside the arch
    d.rounded_rectangle(box(0, -N_HEIGHT, N_WIDTH, -N_HEIGHT + 2 * ARCH + 60), radius=ARCH * s, fill=INK,
                        corners=(True, True, False, False))
    for x in (0, N_WIDTH - STEM):
        d.rounded_rectangle(box(x, -N_HEIGHT + ARCH, x + STEM, 0), radius=FOOT * s, fill=INK,
                            corners=(False, False, True, True))
    d.rounded_rectangle(box(STEM, -N_HEIGHT + STEM, N_WIDTH - STEM, 2 * INNER), radius=INNER * s, fill=TILE,
                        corners=(True, True, False, False))
    return im.resize((size, size), Image.LANCZOS)


def svg():
    edge = (1024 - SQUARE) / 2
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect x="{edge:g}" y="{edge:g}" width="{SQUARE}" height="{SQUARE}" rx="{CORNER:g}" fill="#000"/>
  <path transform="translate({N_X:g} {N_Y:g}) scale({N_SCALE:g})" d="{N_PATH}" fill="#fff"/>
</svg>
'''


open(os.path.join(HERE, 'icon.svg'), 'w').write(svg())
for name, size in [('32x32.png', 32), ('128x128.png', 128), ('128x128@2x.png', 256), ('icon.png', 512)]:
    draw(size).save(os.path.join(HERE, name))
draw(256).save(os.path.join(HERE, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (256, 256)])
with tempfile.TemporaryDirectory() as tmp:
    iconset = os.path.join(tmp, 'icon.iconset')
    os.mkdir(iconset)
    for points in (16, 32, 128, 256, 512):
        draw(points).save(os.path.join(iconset, f'icon_{points}x{points}.png'))
        draw(points * 2).save(os.path.join(iconset, f'icon_{points}x{points}@2x.png'))
    subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(HERE, 'icon.icns')], check=True)
print('icons written to', HERE)
