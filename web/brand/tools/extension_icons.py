"""The wallet extension's icons, from the brand's square n (icon_n_white.svg's path).

Each size puts the n's stems on whole pixels (a straight shrink of the 1024 tile lands them on half pixels and
blurs them): the n is 600 units wide with 120-unit stems, so a scale of 1/60, 1/30 or 1/20 makes the stems 2, 4 or
6 px. Toolbar icons are a black square (the wallet's tiles have square corners) with a white n; the store icon is
a 96 px tile in a 128 px canvas (Chrome Web Store guidance); the logo is white with a black n.
The two drawn tiles (the Home tab's, white with the n cut out, and About's) carry the path placed in the 1024
tile, so they need no transform.

    python3 web/brand/tools/extension_icons.py <extension build/_raw folder>
"""
import io, subprocess, sys
from PIL import Image

N = ('M30 0 L90 0 A30 30 0 0 0 120 -30 L120 -436 A50 50 0 0 1 170 -486 L430 -486 A50 50 0 0 1 480 -436 L480 -30 '
     'A30 30 0 0 0 510 0 L570 0 A30 30 0 0 0 600 -30 L600 -436 A170 170 0 0 0 430 -606 L170 -606 A170 170 0 0 0 0 -436 '
     'L0 -30 A30 30 0 0 0 30 0 Z')


def tile(size, scale, x, baseline, ground, ink, square=None):
    """A size-px picture: ground (or a ground square at `square` = (at, side) on a clear canvas), the n in ink."""
    back = (f'<rect width="{size}" height="{size}" fill="{ground}"/>' if square is None
            else f'<rect x="{square[0]}" y="{square[0]}" width="{square[1]}" height="{square[1]}" fill="{ground}"/>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">{back}'
           f'<path transform="translate({x} {baseline}) scale({scale})" d="{N}" fill="{ink}"/></svg>')
    png = subprocess.run(['rsvg-convert', '-w', str(size), '-h', str(size)], input=svg.encode(), capture_output=True,
                         check=True).stdout
    return Image.open(io.BytesIO(png)).convert('RGBA')


def placed(x=176.0, baseline=851.4, scale=1.12):
    """The n's path moved into the 1024 tile (as icon_n_white.svg places it), in absolute numbers."""
    import re
    out, numbers = [], iter([])
    for token in re.findall(r'[A-Z]|-?[0-9.]+', N):
        if token.isalpha():
            out.append(token)
            command, i = token, 0
            continue
        value = float(token)
        if command == 'A':  # rx ry rotation large sweep x y: only the radii and the point move
            value = value * scale if i in (0, 1) else (value * scale + (x if i == 5 else baseline) if i in (5, 6) else value)
            i = (i + 1) % 7
        else:  # M and L: x y
            value = value * scale + (x if i == 0 else baseline)
            i = (i + 1) % 2
        out.append(f'{round(value, 2):g}')
    return ' '.join(out).replace(' Z', ' Z')


def drawn(raw):
    d = placed()
    head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="{w}" height="{w}">\n<!-- noshi\'s mark: the brand\'s "n" in a square tile -->\n'
    with open(f'{raw}/images/icons/protocol/noshi.svg', 'w') as f:
        f.write(head.format(w=21) + f'<path fill="#fff" fill-rule="evenodd" d="M0 0H1024V1024H0Z {d}"/>\n</svg>\n')
    with open(f'{raw}/images/icons/settings/aboutus.svg', 'w') as f:
        f.write(head.format(w=82) + f'<rect width="1024" height="1024" fill="#fff"/><path fill="#000" d="{d}"/>\n</svg>\n')


def main(raw):
    black, white = '#000', '#fff'
    # the n is 600 wide and 600 tall, so it sits in the middle: (size - 600 * scale) / 2 on every side
    sizes = {16: tile(16, 1 / 60, 3, 13, black, white), 32: tile(32, 1 / 30, 6, 26, black, white),
             48: tile(48, 1 / 20, 9, 39, black, white)}
    for size, picture in sizes.items():
        picture.save(f'{raw}/images/logo/logo@{size}x.png')
    tile(128, 1 / 10, 34, 94, black, white, square=(16, 96)).save(f'{raw}/images/logo/logo@128x.png')
    tile(210, 0.23, 36, 174, white, black).convert('RGB').save(f'{raw}/images/logo/wallet-logo.png')
    big = tile(256, 0.28, 44, 212, black, white)
    big.save(f'{raw}/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48), (256, 256)],
             append_images=[sizes[16], sizes[32], sizes[48]])
    drawn(raw)


if __name__ == '__main__':
    main(sys.argv[1])
