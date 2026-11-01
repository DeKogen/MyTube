# Генерирует иконки MyTube: ретро-телевизор с объёмом, бликами и толстой кнопкой play.
# Идея — против «обезличенных» плоских логотипов: у иконки должны быть характер, глубина и детали.
# Запуск: python icons/make-icons.py   (нужен Pillow: pip install pillow)

from PIL import Image, ImageDraw, ImageFilter
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SS = 8  # суперсэмплинг


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def gradient(size, top, bottom, vertical=True):
    w, h = size
    img = Image.new('RGBA', size)
    px = img.load()
    for y in range(h):
        for x in range(w):
            t = (y / max(h - 1, 1)) if vertical else (x / max(w - 1, 1))
            px[x, y] = lerp(top, bottom, t)
    return img


def rounded_mask(size, box, r):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).rounded_rectangle(box, r, fill=255)
    return m


def ellipse_mask(size, box):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).ellipse(box, fill=255)
    return m


def paste_grad(base, box, top, bottom, radius=None, vertical=True, ellipse=False):
    x0, y0, x1, y1 = box
    g = gradient((x1 - x0, y1 - y0), top, bottom, vertical)
    if ellipse:
        m = ellipse_mask(g.size, (0, 0, g.size[0] - 1, g.size[1] - 1))
    else:
        m = rounded_mask(g.size, (0, 0, g.size[0] - 1, g.size[1] - 1), radius or 0)
    base.paste(g, (x0, y0), m)


def shadow(base, mask, offset, blur, color):
    sh = Image.new('RGBA', base.size, (0, 0, 0, 0))
    col = Image.new('RGBA', base.size, color)
    sh.paste(col, offset, mask)
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    return Image.alpha_composite(base, sh)


def draw_icon(px, detail):
    """px — итоговый размер, detail — 'full' | 'mid' | 'tiny'."""
    S = px * SS
    u = S / 128.0  # единица = 1 px на иконке 128
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))

    # ---- антенны (кроме крошечной) ----
    if detail != 'tiny':
        d = ImageDraw.Draw(img)
        w = max(int(4.5 * u), 1)
        for (x0, y0, x1, y1) in [(64, 30, 30, 4), (64, 30, 98, 4)]:
            d.line([(x0 * u, y0 * u), (x1 * u, y1 * u)], fill=(60, 50, 48, 255), width=w + int(2 * u))
            d.line([(x0 * u, y0 * u), (x1 * u, y1 * u)], fill=(200, 190, 185, 255), width=w)
        for (cx, cy) in [(30, 4), (98, 4)]:
            r = 5 * u
            d.ellipse([cx * u - r, cy * u - r, cx * u + r, cy * u + r], fill=(60, 50, 48, 255))
            r2 = 3.3 * u
            d.ellipse([cx * u - r2, cy * u - r2, cx * u + r2, cy * u + r2], fill=(225, 215, 210, 255))

    # ---- корпус: тень, тёмная кромка, тёплый красно-оранжевый градиент ----
    body = (6, 26, 122, 124) if detail != 'tiny' else (2, 6, 126, 124)
    body_box = tuple(int(v * u) for v in body)
    rad = int(22 * u) if detail != 'tiny' else int(26 * u)
    body_mask = rounded_mask((S, S), body_box, rad)
    img = shadow(img, body_mask, (0, int(4 * u)), 4 * u, (0, 0, 0, 110))

    paste_grad(img, body_box, (150, 32, 28, 255), (96, 16, 18, 255), radius=rad)  # кромка
    inner = tuple(int(v * u) for v in ((10, 30, 118, 120) if detail != 'tiny' else (7, 11, 121, 119)))
    paste_grad(img, inner, (240, 96, 62, 255), (196, 38, 32, 255), radius=int(19 * u))  # корпус

    # верхний блик корпуса
    hl = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hd.rounded_rectangle(tuple(int(v * u) for v in (14, 33, 114, 60)), int(16 * u), fill=(255, 255, 255, 70))
    hl = hl.filter(ImageFilter.GaussianBlur(3 * u))
    hl.putalpha(Image.composite(hl.split()[3], Image.new('L', (S, S), 0), rounded_mask((S, S), inner, int(19 * u))))
    img = Image.alpha_composite(img, hl)

    # ---- экран: утопленная рамка, стеклянный градиент, скруглённый CRT ----
    if detail == 'tiny':
        scr = (24, 28, 104, 104)
    else:
        scr = (18, 38, 94, 112)
    scr_box = tuple(int(v * u) for v in scr)
    bezel = tuple(int(v * u) for v in (scr[0] - 3, scr[1] - 3, scr[2] + 3, scr[3] + 3))
    paste_grad(img, bezel, (70, 12, 12, 255), (120, 30, 26, 255), radius=int(14 * u))
    paste_grad(img, scr_box, (52, 70, 78, 255), (16, 24, 30, 255), radius=int(11 * u))
    # мягкое стеклянное свечение
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse(tuple(int(v * u) for v in (scr[0] - 10, scr[1] - 25, scr[2] + 10, scr[1] + 30)), fill=(190, 220, 230, 90))
    glow = glow.filter(ImageFilter.GaussianBlur(4 * u))
    glow.putalpha(Image.composite(glow.split()[3], Image.new('L', (S, S), 0), rounded_mask((S, S), scr_box, int(11 * u))))
    img = Image.alpha_composite(img, glow)

    # ---- кнопка play: толстая, с объёмным «выдавливанием» ----
    cx = (scr[0] + scr[2]) / 2 + 2
    cy = (scr[1] + scr[3]) / 2
    h = (scr[3] - scr[1]) * 0.56
    wdt = h * 0.9
    tri = [(cx - wdt / 2, cy - h / 2), (cx + wdt / 2, cy), (cx - wdt / 2, cy + h / 2)]
    depth = 4 if detail != 'tiny' else 3
    d = ImageDraw.Draw(img)
    for k in range(depth, 0, -1):  # экструзия вниз-вправо
        off = k * 0.9
        d.polygon([((x + off) * u, (y + off) * u) for x, y in tri], fill=(150, 110, 20, 255))
    tri_mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(tri_mask).polygon([(x * u, y * u) for x, y in tri], fill=255)
    g = gradient((S, S), (255, 232, 120, 255), (240, 170, 40, 255))
    img.paste(g, (0, 0), tri_mask)
    # блик на кнопке
    d = ImageDraw.Draw(img)
    if detail != 'tiny':
        d.line([((tri[0][0] + 2) * u, (tri[0][1] + 3) * u), ((tri[1][0] - 6) * u, (tri[1][1] - 3) * u)],
               fill=(255, 250, 210, 200), width=max(int(1.6 * u), 1))

    # ---- панель справа: ручки и решётка динамика ----
    if detail == 'full':
        d = ImageDraw.Draw(img)
        for (kx, ky, r) in [(107, 48, 6), (107, 68, 6)]:
            d.ellipse([(kx - r) * u, (ky - r) * u, (kx + r) * u, (ky + r) * u], fill=(80, 16, 16, 255))
            d.ellipse([(kx - r + 1) * u, (ky - r + 1) * u, (kx + r - 1) * u, (ky + r - 1) * u], fill=(235, 225, 210, 255))
            d.ellipse([(kx - r + 2) * u, (ky - r + 2) * u, (kx + r - 2) * u, (ky + r - 2) * u], fill=(205, 190, 170, 255))
            d.line([(kx * u, (ky - r + 2) * u), (kx * u, ky * u)], fill=(90, 30, 20, 255), width=max(int(1.6 * u), 1))
        for i in range(5):
            y = 84 + i * 5
            d.line([(100 * u, y * u), (114 * u, y * u)], fill=(120, 22, 22, 255), width=max(int(2 * u), 1))
    elif detail == 'mid':
        d = ImageDraw.Draw(img)
        for (kx, ky, r) in [(106, 52, 7), (106, 78, 7)]:
            d.ellipse([(kx - r) * u, (ky - r) * u, (kx + r) * u, (ky + r) * u], fill=(80, 16, 16, 255))
            d.ellipse([(kx - r + 1.5) * u, (ky - r + 1.5) * u, (kx + r - 1.5) * u, (ky + r - 1.5) * u], fill=(230, 220, 205, 255))

    # ---- ножки ----
    if detail != 'tiny':
        d = ImageDraw.Draw(img)
        for (x0, x1) in [(26, 42), (86, 102)]:
            d.rounded_rectangle([x0 * u, 121 * u, x1 * u, 127 * u], int(3 * u), fill=(70, 20, 18, 255))

    return img.resize((px, px), Image.LANCZOS)


if __name__ == '__main__':
    for px, detail in [(128, 'full'), (48, 'mid'), (16, 'tiny')]:
        draw_icon(px, detail).save(os.path.join(HERE, f'{px}.png'))
    # Большой превью-вариант для просмотра
    draw_icon(512, 'full').save(os.path.join(HERE, 'preview-512.png'))
    print('ok')
