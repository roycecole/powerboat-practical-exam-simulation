"""產生 PWA 圖示（不需要額外套件）：藍綠底、白色船身、洋紅舵輪。
用法：python3 tools/make_icons.py"""
import math, struct, zlib, os

def png(path, size, maskable=False):
    S = size
    pad = 0.12 if maskable else 0.0
    rows = []
    for j in range(S):
        row = bytearray([0])
        for i in range(S):
            # 4x 超取樣抗鋸齒
            acc = [0, 0, 0, 0]
            for sy in range(2):
                for sx in range(2):
                    x = (i + (sx + 0.5) / 2) / S
                    y = (j + (sy + 0.5) / 2) / S
                    c = pixel(x, y, maskable, pad)
                    for k in range(4): acc[k] += c[k]
            row += bytes(int(v / 4) for v in acc)
        rows.append(bytes(row))
    raw = b''.join(rows)
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', S, S, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    open(path, 'wb').write(data)

TEAL, WHITE, MAG, NAVY, WATER = (11, 106, 132, 255), (255, 255, 255, 255), (173, 42, 141, 255), (29, 44, 76, 255), (95, 151, 173, 255)

def pixel(x, y, maskable, pad):
    # 圓角方形底（maskable 用滿版）
    if not maskable:
        r = 0.18
        cx, cy = min(max(x, r), 1 - r), min(max(y, r), 1 - r)
        if (x - cx) ** 2 + (y - cy) ** 2 > r * r: return (0, 0, 0, 0)
    # 內容縮放到安全區
    k = 1 - 2 * pad
    u, v = (x - pad) / k, (y - pad) / k
    col = TEAL
    # 水面
    if v > 0.72: col = WATER
    # 船身：梯形，船頭在右
    if 0.55 < v < 0.72:
        t = (v - 0.55) / 0.17
        left, right = 0.14 + 0.06 * t, 0.86 - 0.16 * t
        if left < u < right: col = WHITE
    if 0.66 < v < 0.72 and 0.18 < u < 0.74: col = NAVY
    # 駕駛艙
    if 0.40 < v < 0.55 and 0.30 < u < 0.60: col = WHITE
    if 0.43 < v < 0.50 and 0.40 < u < 0.57: col = TEAL
    # 舵輪（右上）
    d = math.hypot(u - 0.72, v - 0.30)
    if 0.11 < d < 0.15: col = MAG
    if d < 0.035: col = MAG
    for a in range(6):
        ang = a * math.pi / 3
        px, py = u - 0.72, v - 0.30
        along = px * math.cos(ang) + py * math.sin(ang)
        perp = -px * math.sin(ang) + py * math.cos(ang)
        if 0 < along < 0.19 and abs(perp) < 0.012: col = MAG
    return col

os.makedirs('icons', exist_ok=True)
for s in (192, 512): png(f'icons/icon-{s}.png', s)
png('icons/maskable-512.png', 512, maskable=True)
png('icons/apple-touch-icon.png', 180)
print('ok')
