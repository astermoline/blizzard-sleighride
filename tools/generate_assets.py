#!/usr/bin/env python3
"""
Blizzard Sleighride — Procedural Seamless Asset Generator
Generates:
  - All 9 conveyor background tiles (2500x2500 / 2500x1250) with pixel-verified seams
  - Compact 3x3 5-seat sleigh with outer brass side-runner handholds (500x300)
  - Hitched reindeer harness tiles (base, saddled flank, Dasher, Dancer, Rudolph)
  - Corrupted Reindeer boss tokens (Dasher, Dancer, Rudolph)
  - Targetable obstacles, mirror-mirages, and aerial storm monsters

Run: python3 tools/generate_assets.py
"""

from __future__ import annotations

import math
import os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
BG_DIR = ASSETS / "bg"
VEH_DIR = ASSETS / "vehicle"
TOK_DIR = ASSETS / "tokens"
OBS_DIR = ASSETS / "obstacles"

W = 2500
H_FULL = 2500
H_TRANS = 1250

# Work at 625px wide for ultra-fast, smooth atmospheric synthesis, then upscale to 2500px
# and layer crisp full-res stars/snow streaks/debris on top before seam-locking.
WORK_W = 625


def ensure_dirs() -> None:
    for d in (BG_DIR, VEH_DIR, TOK_DIR, OBS_DIR):
        d.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# Periodic 2D Noise (Vertically tileable on cylinder y in [0, H))
# ---------------------------------------------------------------------------
def periodic_fbm(
    w: int,
    h: int,
    seed: int,
    octaves: list[tuple[int, int, float]],
    x_stretch: float = 1.0,
) -> np.ndarray:
    """
    Generate vertically periodic smooth noise in [0, 1] of shape (h, w).
    Because y uses integer harmonic frequencies (2*pi*ky*y/h), the field is
    C-infinity continuous across y=0 and y=h-1.
    """
    rng = np.random.default_rng(seed)
    xs = np.linspace(0.0, 2.0 * math.pi * x_stretch, w, endpoint=False, dtype=np.float32)
    ys = np.linspace(0.0, 2.0 * math.pi, h, endpoint=False, dtype=np.float32)
    X, Y = np.meshgrid(xs, ys)

    acc = np.zeros((h, w), dtype=np.float32)
    total_amp = 0.0
    for fx, fy, amp in octaves:
        # Combine 3 randomized wave directions per octave for rich organic clouds
        for _ in range(3):
            kx = rng.uniform(0.6, 1.4) * fx * rng.choice([-1.0, 1.0])
            ky = max(1, int(round(fy))) * rng.choice([-1, 1])
            phase = rng.uniform(0.0, 2.0 * math.pi)
            acc += amp * np.sin(kx * X + ky * Y + phase)
            total_amp += amp
    acc = (acc / max(total_amp, 1e-6)) * 0.5 + 0.5
    return np.clip(acc, 0.0, 1.0)


def lerp_rgb(c0: tuple[int, int, int], c1: tuple[int, int, int], t: np.ndarray) -> np.ndarray:
    t3 = np.clip(t, 0.0, 1.0)[..., None]
    a = np.array(c0, dtype=np.float32)
    b = np.array(c1, dtype=np.float32)
    return a * (1.0 - t3) + b * t3


def quintic(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0.0, 1.0)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def add_wrapped_streaks(
    img: Image.Image,
    seed: int,
    count: int,
    length_range: tuple[int, int],
    width_range: tuple[int, int],
    angle_deg: float,
    color_rgba: tuple[int, int, int, int],
) -> Image.Image:
    """Draw vertically wrapping wind/snow streaks onto an RGBA overlay and composite."""
    w, h = img.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    rng = np.random.default_rng(seed)
    rad = math.radians(angle_deg)
    dx_unit = math.sin(rad)
    dy_unit = math.cos(rad)

    for _ in range(count):
        x0 = float(rng.uniform(0, w))
        y0 = float(rng.uniform(0, h))
        length = float(rng.uniform(*length_range))
        lw = int(rng.integers(width_range[0], width_range[1] + 1))
        alpha_scale = float(rng.uniform(0.45, 1.0))
        col = (
            color_rgba[0],
            color_rgba[1],
            color_rgba[2],
            int(color_rgba[3] * alpha_scale),
        )
        x1 = x0 + dx_unit * length
        y1 = y0 + dy_unit * length
        # Draw wrapped copies at y - h, y, y + h for seamless vertical tiling
        for shift in (-h, 0, h):
            if (y0 + shift < h + 60 and y1 + shift > -60) or (y1 + shift < h + 60 and y0 + shift > -60):
                draw.line([(x0, y0 + shift), (x1, y1 + shift)], fill=col, width=lw)

    return Image.alpha_composite(img.convert("RGBA"), overlay)


def add_wrapped_debris(
    img: Image.Image,
    seed: int,
    count: int,
    radius_range: tuple[int, int],
    fill_palette: list[tuple[int, int, int, int]],
    rim_color: tuple[int, int, int, int],
) -> Image.Image:
    """Draw small background tumbling ice shards/debris wrapped seamlessly in Y."""
    w, h = img.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    rng = np.random.default_rng(seed)

    for _ in range(count):
        cx = float(rng.uniform(40, w - 40))
        cy = float(rng.uniform(0, h))
        r = float(rng.uniform(*radius_range))
        verts = int(rng.integers(5, 8))
        angles = np.sort(rng.uniform(0, 2 * math.pi, verts))
        radii = rng.uniform(0.55 * r, 1.05 * r, verts)
        fill = fill_palette[int(rng.integers(0, len(fill_palette)))]
        for shift in (-h, 0, h):
            if -r - 10 <= cy + shift <= h + r + 10:
                pts = [
                    (cx + math.cos(a) * rv, cy + shift + math.sin(a) * rv)
                    for a, rv in zip(angles, radii)
                ]
                draw.polygon(pts, fill=fill, outline=rim_color)

    return Image.alpha_composite(img.convert("RGBA"), overlay)


def add_wrapped_stars(img: Image.Image, seed: int, count: int) -> Image.Image:
    w, h = img.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    rng = np.random.default_rng(seed)
    colors = [
        (255, 255, 255, 210),
        (170, 235, 255, 195),
        (235, 180, 255, 190),
        (170, 255, 220, 185),
    ]
    for _ in range(count):
        x = float(rng.uniform(0, w))
        y = float(rng.uniform(0, h))
        r = float(rng.uniform(1.2, 3.6))
        col = colors[int(rng.integers(0, len(colors)))]
        for shift in (-h, 0, h):
            if -6 <= y + shift <= h + 6:
                draw.ellipse([x - r, y + shift - r, x + r, y + shift + r], fill=col)
    return Image.alpha_composite(img.convert("RGBA"), overlay)


def lock_self_loop_seam(arr: np.ndarray, blend_rows: int = 12) -> np.ndarray:
    """
    Guarantee mathematically identical top/bottom seam: arr[0] == arr[-1]
    while smoothing over a tiny collar so there is zero step artifact.
    """
    out = arr.astype(np.float32).copy()
    seam = 0.5 * (out[0] + out[-1])
    for i in range(blend_rows):
        w = (1.0 - i / blend_rows) ** 2
        out[i] = out[i] * (1.0 - w) + seam * w
        out[-1 - i] = out[-1 - i] * (1.0 - w) + seam * w
    out[0] = seam
    out[-1] = seam
    return np.clip(np.round(out), 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 4 Self-Looping Core Sections (S1 - S4)
# ---------------------------------------------------------------------------
def build_section_1() -> Image.Image:
    """Section 1: Outer Void — swirling Far Realm auroras, stars, light wisps."""
    wh = WORK_W
    base_n = periodic_fbm(WORK_W, wh, 101, [(1.5, 1, 1.0), (3.0, 2, 0.55), (6.0, 4, 0.25)])
    aurora_1 = periodic_fbm(WORK_W, wh, 102, [(1.0, 1, 1.0), (2.5, 2, 0.6), (5.0, 3, 0.3)], x_stretch=1.4)
    aurora_2 = periodic_fbm(WORK_W, wh, 103, [(1.2, 2, 1.0), (3.2, 3, 0.5), (7.0, 5, 0.2)], x_stretch=1.2)

    rgb = lerp_rgb((8, 12, 34), (24, 28, 72), base_n)

    # Ribbon-like emerald-cyan and violet-magenta auroras
    ribbon1 = np.exp(-((aurora_1 - 0.52) / 0.12) ** 2)
    ribbon2 = np.exp(-((aurora_2 - 0.48) / 0.11) ** 2)
    rgb = rgb + ribbon1[..., None] * np.array([35, 195, 185], dtype=np.float32) * 0.72
    rgb = rgb + ribbon2[..., None] * np.array([185, 65, 215], dtype=np.float32) * 0.58

    # Subtle icy wisps
    wisp = periodic_fbm(WORK_W, wh, 104, [(4.0, 3, 0.7), (9.0, 6, 0.4)])
    rgb = rgb + np.clip((wisp - 0.62) * 2.5, 0, 1)[..., None] * np.array([165, 220, 255], dtype=np.float32) * 0.35

    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").resize(
        (W, H_FULL), Image.Resampling.BICUBIC
    )
    img = add_wrapped_stars(img, 111, 520)
    img = add_wrapped_streaks(img, 112, 260, (40, 130), (1, 3), 8.0, (215, 240, 255, 85))
    img = add_wrapped_debris(
        img,
        113,
        24,
        (10, 26),
        [(130, 185, 230, 145), (170, 215, 245, 135)],
        (230, 250, 255, 165),
    )
    arr = lock_self_loop_seam(np.array(img.convert("RGB")))
    return Image.fromarray(arr, "RGB")


def build_section_2() -> Image.Image:
    """Section 2: Gale & Debris — roaring arctic wind, blowing snow, denser debris."""
    wh = WORK_W
    cloud = periodic_fbm(WORK_W, wh, 201, [(2.0, 2, 1.0), (4.5, 4, 0.6), (9.0, 6, 0.35)])
    gust = periodic_fbm(WORK_W, wh, 202, [(1.5, 3, 1.0), (5.0, 6, 0.5), (11.0, 9, 0.3)], x_stretch=2.0)

    rgb = lerp_rgb((18, 34, 62), (62, 98, 142), cloud)
    gust_band = np.clip((gust - 0.45) * 1.9, 0, 1)
    rgb = rgb + gust_band[..., None] * np.array([115, 155, 195], dtype=np.float32) * 0.55

    # Faint dying aurora glimmer in the wind
    glimmer = np.exp(-((cloud - 0.65) / 0.14) ** 2)
    rgb = rgb + glimmer[..., None] * np.array([40, 145, 175], dtype=np.float32) * 0.25

    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").resize(
        (W, H_FULL), Image.Resampling.BICUBIC
    )
    img = add_wrapped_streaks(img, 211, 780, (70, 220), (2, 4), 16.0, (225, 244, 255, 125))
    img = add_wrapped_streaks(img, 212, 320, (120, 310), (3, 6), 19.0, (185, 220, 248, 85))
    img = add_wrapped_debris(
        img,
        213,
        65,
        (12, 34),
        [(110, 165, 215, 175), (165, 210, 240, 165), (85, 125, 170, 175)],
        (235, 250, 255, 195),
    )
    arr = lock_self_loop_seam(np.array(img.convert("RGB")))
    return Image.fromarray(arr, "RGB")


def build_section_3() -> Image.Image:
    """Section 3: Heavy Storm — dark storm banks, thick blizzard snow, thunder veins."""
    wh = WORK_W
    storm = periodic_fbm(WORK_W, wh, 301, [(2.2, 2, 1.0), (5.0, 4, 0.65), (10.0, 8, 0.4)])
    fog = periodic_fbm(WORK_W, wh, 302, [(1.4, 2, 1.0), (3.5, 5, 0.6), (8.0, 8, 0.35)])
    vein = periodic_fbm(WORK_W, wh, 303, [(6.0, 5, 1.0), (14.0, 10, 0.5)])

    rgb = lerp_rgb((22, 30, 48), (88, 108, 134), storm)
    fog_bank = np.clip((fog - 0.42) * 1.85, 0, 1)
    rgb = lerp_rgb((0, 0, 0), (195, 215, 235), fog_bank) * 0.48 + rgb * (1.0 - fog_bank[..., None] * 0.38)

    # Subtle frost-lightning arcs inside the storm clouds
    lightning = np.exp(-((vein - 0.5) / 0.025) ** 2)
    rgb = rgb + lightning[..., None] * np.array([150, 225, 255], dtype=np.float32) * 0.55

    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").resize(
        (W, H_FULL), Image.Resampling.BICUBIC
    )
    img = add_wrapped_streaks(img, 311, 1350, (90, 290), (2, 5), 24.0, (235, 246, 255, 145))
    img = add_wrapped_streaks(img, 312, 420, (160, 380), (4, 8), 27.0, (200, 225, 245, 95))
    img = add_wrapped_debris(
        img,
        313,
        95,
        (14, 38),
        [(80, 115, 155, 190), (145, 185, 220, 185), (55, 78, 110, 195)],
        (225, 245, 255, 200),
    )
    arr = lock_self_loop_seam(np.array(img.convert("RGB")))
    return Image.fromarray(arr, "RGB")


def build_section_4() -> Image.Image:
    """Section 4: Maelstrom Gauntlet — peak whiteout intensity, razor ice bands."""
    wh = WORK_W
    vortex = periodic_fbm(WORK_W, wh, 401, [(2.5, 3, 1.0), (6.0, 5, 0.7), (13.0, 9, 0.45)])
    whiteout = periodic_fbm(WORK_W, wh, 402, [(1.6, 2, 1.0), (4.5, 6, 0.65), (9.5, 10, 0.4)])
    fracture = periodic_fbm(WORK_W, wh, 403, [(7.0, 6, 1.0), (16.0, 12, 0.5)])

    rgb = lerp_rgb((46, 66, 96), (175, 204, 228), vortex)
    wo_mask = np.clip((whiteout - 0.36) * 1.75, 0, 1)
    rgb = rgb * (1.0 - wo_mask[..., None] * 0.55) + np.array([232, 244, 255], dtype=np.float32) * (
        wo_mask[..., None] * 0.55
    )

    # Sharp dark-ice shear bands and crimson-violet storm discharge hints
    shear = np.exp(-((fracture - 0.5) / 0.035) ** 2)
    rgb = rgb - shear[..., None] * np.array([45, 55, 70], dtype=np.float32) * 0.45

    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), "RGB").resize(
        (W, H_FULL), Image.Resampling.BICUBIC
    )
    img = add_wrapped_streaks(img, 411, 2100, (110, 360), (2, 6), 31.0, (245, 251, 255, 170))
    img = add_wrapped_streaks(img, 412, 650, (180, 440), (5, 10), 34.0, (175, 212, 242, 110))
    img = add_wrapped_debris(
        img,
        413,
        120,
        (16, 44),
        [(62, 95, 138, 205), (165, 208, 240, 195), (38, 56, 86, 210)],
        (245, 252, 255, 220),
    )
    arr = lock_self_loop_seam(np.array(img.convert("RGB")))
    return Image.fromarray(arr, "RGB")


# ---------------------------------------------------------------------------
# Seam-Locked Transitions & Start/End Caps
# ---------------------------------------------------------------------------
def build_transition_between(
    top_target: Image.Image,
    bottom_target: Image.Image,
    height: int,
    seed: int,
    streak_count: int,
    streak_angle: float,
    streak_rgba: tuple[int, int, int, int],
) -> Image.Image:
    """
    Build a transition tile of size (2500, height) where:
      - Top edge (y=0) matches Bottom edge of `top_target` (y=H-1)
      - Bottom edge (y=height-1) matches Top edge of `bottom_target` (y=0)
    Note: top_target scrolls above this tile; bottom_target scrolls below this tile.
    """
    top_arr = np.array(top_target.convert("RGB"), dtype=np.float32)
    bot_arr = np.array(bottom_target.convert("RGB"), dtype=np.float32)

    # Extract bottom half of top_target (so top of transition continues top_target's bottom)
    # and top half of bottom_target (so bottom of transition continues bottom_target's top).
    top_slice = top_arr[-height:, :, :]
    bot_slice = bot_arr[:height, :, :]

    # Create organic noisy transition boundary in the middle 70% while keeping outer 15% pure!
    noise = periodic_fbm(WORK_W, max(2, height // 4), seed, [(2.5, 1, 0.7), (6.0, 2, 0.35)])
    noise_full = np.array(
        Image.fromarray((noise * 255).astype(np.uint8)).resize((W, height), Image.Resampling.BICUBIC),
        dtype=np.float32,
    ) / 255.0

    y_norm = np.linspace(0.0, 1.0, height, dtype=np.float32)[:, None]
    # Perturb the middle blend front organically, tapering perturbation to 0 near top/bottom edges
    edge_envelope = np.sin(math.pi * y_norm) ** 2
    warped = np.clip((y_norm - 0.08) / 0.84 + (noise_full - 0.5) * 0.24 * edge_envelope, 0.0, 1.0)
    blend = quintic(warped)[..., None]

    # Blended transition body
    out = top_slice * (1.0 - blend) + bot_slice * blend

    # Add extra atmospheric wind streaks strictly in the middle band (fade to 0 at edges)
    img = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB")
    mid_overlay = Image.new("RGBA", (W, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(mid_overlay)
    rng = np.random.default_rng(seed + 50)
    rad = math.radians(streak_angle)
    dx_u, dy_u = math.sin(rad), math.cos(rad)
    for _ in range(streak_count):
        x0 = float(rng.uniform(0, W))
        y0 = float(rng.uniform(height * 0.18, height * 0.82))
        length = float(rng.uniform(80, 220))
        lw = int(rng.integers(2, 5))
        col = (streak_rgba[0], streak_rgba[1], streak_rgba[2], int(streak_rgba[3] * rng.uniform(0.4, 0.9)))
        draw.line([(x0, y0), (x0 + dx_u * length, y0 + dy_u * length)], fill=col, width=lw)

    # Fade overlay alpha near top/bottom edges so edges remain untouched
    ov_arr = np.array(mid_overlay, dtype=np.float32)
    alpha_mask = np.sin(math.pi * np.linspace(0.0, 1.0, height, dtype=np.float32)) ** 3
    ov_arr[..., 3] *= alpha_mask[:, None]
    img = Image.alpha_composite(img.convert("RGBA"), Image.fromarray(ov_arr.astype(np.uint8), "RGBA")).convert("RGB")

    # Enforce pixel-exact edge rows matching their adjacent tiles
    final_arr = np.array(img, dtype=np.float32)
    collar = 14
    for i in range(collar):
        w_t = (1.0 - i / collar) ** 2
        final_arr[i] = final_arr[i] * (1.0 - w_t) + top_arr[-1 - i] * w_t
        final_arr[-1 - i] = final_arr[-1 - i] * (1.0 - w_t) + bot_arr[i] * w_t
    final_arr[0] = top_arr[-1]
    final_arr[-1] = bot_arr[0]
    return Image.fromarray(np.clip(np.round(final_arr), 0, 255).astype(np.uint8), "RGB")


def build_transition_1_snowglobe(s1: Image.Image) -> Image.Image:
    """
    Transition 1: Snowglobe Edge (2500x2500).
    Top (y=0) == Bottom(S1). Bottom depicts the sheared snowy cliff, timber launch deck,
    and glowing glass-like Snowglobe boundary rim.
    """
    s1_arr = np.array(s1.convert("RGB"), dtype=np.float32)
    base = Image.fromarray(s1_arr.astype(np.uint8), "RGB").convert("RGBA")
    overlay = Image.new("RGBA", (W, H_FULL), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    # Curved crystalline Snowglobe glass horizon arc around y=1260..1460
    arc_pts = []
    for x in range(0, W + 25, 25):
        nx = (x - W / 2) / (W / 2)
        y = 1360 + int(150 * (nx * nx))
        arc_pts.append((x, y))

    # Glowing glass dome refraction halo
    for width, alpha, col in [
        (90, 45, (140, 230, 255)),
        (46, 95, (185, 245, 255)),
        (16, 185, (235, 252, 255)),
    ]:
        draw.line(arc_pts, fill=(*col, alpha), width=width)

    # Snowy cliff mass below the glass rim
    cliff_poly = list(arc_pts) + [(W, H_FULL), (0, H_FULL)]
    draw.polygon(cliff_poly, fill=(196, 218, 236, 255))

    # Depth-shaded snow terraces & sheared cliff lip
    rng = np.random.default_rng(19)
    for layer_i, (y_off, col) in enumerate([
        (35, (168, 198, 224, 255)),
        (115, (218, 234, 246, 255)),
        (230, (232, 243, 252, 255)),
    ]):
        pts = [(x, y + y_off + int(rng.integers(-14, 15))) for x, y in arc_pts] + [(W, H_FULL), (0, H_FULL)]
        draw.polygon(pts, fill=col)

    # Timber & stone launch runway in Lane 3 (cols 10..14 => x=1000..1500, y=1440..2500)
    draw.rectangle([1015, 1440, 1485, H_FULL], fill=(92, 66, 48, 245), outline=(58, 38, 26, 255), width=6)
    for plank_y in range(1460, H_FULL, 36):
        draw.line([(1020, plank_y), (1480, plank_y)], fill=(68, 46, 32, 210), width=3)

    # Parallel polished ice-steel sleigh launch rails
    for rx in (1105, 1395):
        draw.rectangle([rx - 10, 1420, rx + 10, H_FULL], fill=(185, 224, 248, 255), outline=(105, 148, 182, 255), width=3)

    # Stable eaves & warm golden lanterns flanking the launch pad
    for sx0, sx1 in ((540, 960), (1540, 1960)):
        draw.rectangle([sx0, 1860, sx1, 2420], fill=(116, 72, 48, 255), outline=(62, 36, 22, 255), width=8)
        # Snow-drifted roof ridge
        mid_x = (sx0 + sx1) // 2
        draw.rectangle([sx0 + 18, 1885, sx1 - 18, 2395], fill=(232, 243, 252, 235))
        draw.line([(mid_x, 1880), (mid_x, 2400)], fill=(150, 180, 208, 255), width=8)

    # Warm glowing brass launch lanterns along the deck edges
    for lx in (990, 1510):
        for ly in (1520, 1780, 2040, 2300):
            draw.ellipse([lx - 42, ly - 42, lx + 42, ly + 42], fill=(255, 195, 80, 65))
            draw.ellipse([lx - 20, ly - 20, lx + 20, ly + 20], fill=(255, 225, 125, 160))
            draw.ellipse([lx - 9, ly - 9, lx + 9, ly + 9], fill=(255, 248, 205, 255), outline=(145, 92, 24, 255), width=2)

    # Snowdrifts & pine silhouettes on outer edges (lanes 1 & 5)
    for tx, ty, tr in [
        (180, 1750, 75), (340, 1920, 90), (210, 2180, 82), (420, 2290, 70),
        (2160, 1760, 80), (2320, 1960, 95), (2110, 2210, 78), (2330, 2340, 86),
    ]:
        draw.ellipse([tx - tr, ty - tr, tx + tr, ty + tr], fill=(28, 74, 62, 240), outline=(16, 46, 38, 255), width=4)
        draw.ellipse([tx - tr * 0.65, ty - tr * 0.65, tx + tr * 0.65, ty + tr * 0.65], fill=(228, 242, 252, 220))

    comp = Image.alpha_composite(base, overlay).convert("RGB")
    arr = np.array(comp, dtype=np.float32)
    # Pixel-exact lock at top edge (y=0) to Bottom(S1)
    collar = 16
    for i in range(collar):
        w_t = (1.0 - i / collar) ** 2
        arr[i] = arr[i] * (1.0 - w_t) + s1_arr[-1 - i] * w_t
    arr[0] = s1_arr[-1]
    return Image.fromarray(np.clip(np.round(arr), 0, 255).astype(np.uint8), "RGB")


def build_final_landing_pad(s4: Image.Image) -> Image.Image:
    """
    Final Section: Ice Castle Landing Pad (2500x2500).
    Bottom (y=2499) == Top(S4). Stop position (y=0) places the stationary sleigh
    (rows 19..21, y=1900..2200) and all 9 hitched reindeer (rows 14..18, y=1400..1900)
    squarely inside the Grand Octagonal Crystal Landing Pad centered at (1250, 1810),
    with a crystalline Honor Causeway leading north to the Castle's Grand Staircase.
    """
    s4_arr = np.array(s4.convert("RGB"), dtype=np.float32)

    wh = WORK_W
    ice_noise = periodic_fbm(WORK_W, wh, 901, [(2.0, 2, 0.8), (5.0, 4, 0.45), (10.0, 7, 0.25)])
    castle_bg = lerp_rgb((22, 40, 74), (92, 138, 186), ice_noise)
    castle_img = Image.fromarray(np.clip(castle_bg, 0, 255).astype(np.uint8), "RGB").resize(
        (W, H_FULL), Image.Resampling.BICUBIC
    )
    castle_arr = np.array(castle_img, dtype=np.float32)

    # Blend into S4 maelstrom strictly near the bottom cliff abyss (y=2250..2500)
    y_norm = np.linspace(0.0, 1.0, H_FULL, dtype=np.float32)[:, None]
    blend = quintic(np.clip((y_norm - 0.90) / 0.09, 0.0, 1.0))[..., None]
    out = castle_arr * (1.0 - blend) + s4_arr * blend

    base = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    overlay = Image.new("RGBA", (W, H_FULL), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    # Glacial cliff plateau extending down to y=2395 (well south of sleigh rear at y=2200)
    plateau_pts = [
        (0, 0), (W, 0), (W, 2140), (2220, 2275), (1900, 2355),
        (1600, 2395), (900, 2395), (600, 2355), (280, 2275), (0, 2140),
    ]
    draw.polygon(plateau_pts, fill=(186, 218, 242, 238), outline=(235, 248, 255, 255))

    # Crystalline Honor Causeway linking the Octagon Landing Pad north to the Castle Staircase
    draw.rectangle([1010, 620, 1490, 1300], fill=(208, 234, 252, 252), outline=(240, 252, 255, 255), width=5)
    draw.rectangle([1055, 620, 1445, 1300], fill=(224, 243, 254, 252), outline=(130, 184, 228, 255), width=3)
    for py in range(700, 1280, 100):
        draw.line([(1058, py), (1442, py)], fill=(154, 202, 238, 245), width=3)

    for lx in (960, 1540):
        for ly in (750, 950, 1150):
            draw.ellipse([lx - 34, ly - 34, lx + 34, ly + 34], fill=(150, 232, 255, 245))
            draw.ellipse([lx - 18, ly - 18, lx + 18, ly + 18], fill=(225, 252, 255, 255), outline=(74, 142, 198, 255), width=3)

    # Grand Snow Queen's Ice Castle bastion & crystal staircases at top (y=0..640)
    draw.rectangle([0, 0, W, 410], fill=(122, 168, 212, 255), outline=(225, 246, 255, 255), width=6)
    for tcx, tcy, r in [(420, 350, 165), (900, 375, 135), (1600, 375, 135), (2080, 350, 165)]:
        oct_pts = [
            (tcx + math.cos(math.pi / 8 + i * math.pi / 4) * r, tcy + math.sin(math.pi / 8 + i * math.pi / 4) * r)
            for i in range(8)
        ]
        draw.polygon(oct_pts, fill=(154, 206, 242, 255), outline=(240, 252, 255, 255))
        inner = [
            (tcx + math.cos(math.pi / 8 + i * math.pi / 4) * r * 0.55, tcy + math.sin(math.pi / 8 + i * math.pi / 4) * r * 0.55)
            for i in range(8)
        ]
        draw.polygon(inner, fill=(214, 242, 255, 255), outline=(100, 160, 210, 255))

    for step in range(10):
        sy = 290 + step * 35
        sw = 420 + step * 26
        shade = 200 + step * 5
        draw.rectangle(
            [1250 - sw // 2, sy, 1250 + sw // 2, sy + 33],
            fill=(min(255, shade), min(255, shade + 24), 255, 255),
            outline=(110, 162, 208, 255),
            width=3,
        )

    # Grand Octagonal Crystal Landing Pad centered at (1250, 1810) -> spans y=1274..2346
    cx, cy = 1250, 1810
    for rad, fill, outline in [
        (580, (142, 192, 232, 255), (235, 250, 255, 255)),
        (510, (186, 224, 248, 255), (102, 154, 202, 255)),
        (380, (214, 238, 252, 255), (120, 185, 232, 255)),
        (200, (162, 215, 248, 255), (255, 255, 255, 255)),
    ]:
        pts = [
            (cx + math.cos(math.pi / 8 + i * math.pi / 4) * rad, cy + math.sin(math.pi / 8 + i * math.pi / 4) * rad)
            for i in range(8)
        ]
        draw.polygon(pts, fill=fill, outline=outline)

    for i in range(8):
        ang = i * math.pi / 4
        x1 = cx + math.cos(ang) * 460
        y1 = cy + math.sin(ang) * 460
        draw.line([(cx, cy), (x1, y1)], fill=(96, 178, 235, 210), width=6)

    # Separate overlay for translucent brazier halos & approach threshold ramp
    glow_ov = Image.new("RGBA", (W, H_FULL), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow_ov)
    for i in range(8):
        ang = math.pi / 8 + i * math.pi / 4
        bx = cx + math.cos(ang) * 545
        by = cy + math.sin(ang) * 545
        gdraw.ellipse([bx - 44, by - 44, bx + 44, by + 44], fill=(120, 228, 255, 85))
        gdraw.ellipse([bx - 22, by - 22, bx + 22, by + 22], fill=(215, 250, 255, 240), outline=(60, 130, 190, 255), width=3)

    gdraw.rectangle([1040, 2315, 1460, 2420], fill=(158, 198, 232, 230), outline=(235, 248, 255, 245), width=5)

    comp = Image.alpha_composite(Image.alpha_composite(base, overlay), glow_ov).convert("RGB")
    arr = np.array(comp, dtype=np.float32)
    collar = 16
    for i in range(collar):
        w_b = (1.0 - i / collar) ** 2
        arr[-1 - i] = arr[-1 - i] * (1.0 - w_b) + s4_arr[i] * w_b
    arr[-1] = s4_arr[0]
    return Image.fromarray(np.clip(np.round(arr), 0, 255).astype(np.uint8), "RGB")


# ---------------------------------------------------------------------------
# Compact 3x3 5-Seat Sleigh + Side-Runner Handholds (500x300, rendered at 2x)
# ---------------------------------------------------------------------------
def build_sleigh_art() -> Image.Image:
    S = 2  # 2x supersampling => 1000x600 -> 500x300
    w, h = 500 * S, 300 * S
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Outer brass Side-Runner Footplates & Curved Grab-Rails (relCol 0 and relCol 4, row 20)
    # Footplates sit centered around (50, 150) and (450, 150) in 1x coords
    for side, x0, x1, rail_x in [("port", 16, 108, 22), ("starboard", 392, 484, 478)]:
        # Support struts connecting to sleigh body
        for sy in (118, 182):
            d.rectangle([min(x0, 110) * S, (sy - 6) * S, max(x1, 390) * S, (sy + 6) * S],
                        fill=(148, 112, 52, 255), outline=(64, 44, 18, 255), width=3)
        # Brass grated footplate
        d.rounded_rectangle(
            [x0 * S, 104 * S, x1 * S, 196 * S],
            radius=16 * S,
            fill=(178, 136, 62, 240),
            outline=(245, 214, 132, 255),
            width=4,
        )
        # Grip ridges on footplate
        for gy in range(118, 188, 14):
            d.line([(x0 + 10) * S, gy * S, (x1 - 10) * S, gy * S], fill=(96, 68, 26, 210), width=3)
        # Curved brass handhold rail & glowing outrider stance ring
        cx = (50 if side == "port" else 450) * S
        cy = 150 * S
        d.ellipse([cx - 36 * S, cy - 36 * S, cx + 36 * S, cy + 36 * S],
                  fill=(30, 44, 62, 115), outline=(255, 222, 132, 235), width=4)
        d.line([(rail_x * S, 108 * S), (rail_x * S, 192 * S)], fill=(252, 224, 142, 255), width=7)

    # Twin curved silver steel sleigh runners beneath the 3x3 body (x=108..392)
    for rx in (114, 386):
        d.rounded_rectangle(
            [(rx - 14) * S, 6 * S, (rx + 14) * S, 294 * S],
            radius=12 * S,
            fill=(192, 214, 232, 255),
            outline=(72, 92, 116, 255),
            width=4,
        )
        d.line([(rx * S, 14 * S), (rx * S, 286 * S)], fill=(242, 250, 255, 220), width=4)

    # Front golden harness yoke bar, twin bridle anchors & 4 trace buckles (aligned to relCol 1 & 3)
    d.rounded_rectangle([120 * S, 6 * S, 380 * S, 24 * S], radius=8 * S,
                        fill=(214, 168, 66, 255), outline=(102, 72, 20, 255), width=4)
    for hx in (150, 350):
        d.ellipse([(hx - 12) * S, 4 * S, (hx + 12) * S, 28 * S],
                  fill=(255, 226, 130, 255), outline=(112, 76, 18, 255), width=4)
    for bx in (131, 169, 331, 369):
        d.ellipse([(bx - 5) * S, 8 * S, (bx + 5) * S, 18 * S],
                  fill=(255, 232, 146, 255), outline=(92, 60, 16, 255), width=3)

    # Main 3x3 Armored Crimson & Gold Sleigh Hull (x=104..396, y=14..292)
    hull_pts = [
        (134 * S, 18 * S), (366 * S, 18 * S),
        (394 * S, 56 * S), (394 * S, 252 * S),
        (356 * S, 290 * S), (144 * S, 290 * S),
        (106 * S, 252 * S), (106 * S, 56 * S),
    ]
    d.polygon(hull_pts, fill=(138, 24, 34, 255), outline=(238, 194, 92, 255))
    # Thick gold trim border
    d.line(hull_pts + [hull_pts[0]], fill=(238, 194, 92, 255), width=8)

    # Interior dark oak floorboards
    inner_pts = [
        (144 * S, 34 * S), (356 * S, 34 * S),
        (376 * S, 64 * S), (376 * S, 244 * S),
        (344 * S, 274 * S), (156 * S, 274 * S),
        (124 * S, 244 * S), (124 * S, 64 * S),
    ]
    d.polygon(inner_pts, fill=(76, 48, 34, 255), outline=(196, 148, 66, 255))
    for px in range(148, 360, 24):
        d.line([(px * S, 38 * S), (px * S, 270 * S)], fill=(54, 32, 20, 200), width=3)

    # Starboard Front Winch Drum near Milgi (relCol 3, row 19 => ~378, 34)
    d.rounded_rectangle([358 * S, 16 * S, 392 * S, 48 * S], radius=6 * S,
                        fill=(196, 152, 68, 255), outline=(74, 52, 16, 255), width=4)

    # Warm glowing Hearth Brazier behind Rear Seat (relCol 2, row 21 => ~250, 278)
    d.ellipse([226 * S, 256 * S, 274 * S, 294 * S], fill=(255, 145, 36, 150))
    d.ellipse([236 * S, 264 * S, 264 * S, 288 * S], fill=(255, 224, 120, 245), outline=(156, 62, 16, 255), width=3)

    # 5 Distinct Interior Token Seat Rings (exact grid centers!)
    seats = [
        (150, 50, (255, 214, 102)),   # 1. Port Front Driver (Emmet)
        (350, 50, (255, 174, 92)),    # 2. Starboard Front Shotgun/Winch (Milgi)
        (150, 150, (176, 138, 255)),  # 3. Port Mid Artillery (Kenia)
        (350, 150, (112, 216, 255)),  # 4. Starboard Mid Storm Control (Brynnar)
        (250, 250, (255, 188, 118)),  # 5. Rear Hearth-Bench Medic (Hilti)
    ]
    for sx, sy, accent in seats:
        # Bench cushion shadow
        d.rounded_rectangle([(sx - 40) * S, (sy - 36) * S, (sx + 40) * S, (sy + 36) * S],
                            radius=14 * S, fill=(104, 24, 34, 225), outline=(228, 184, 88, 255), width=4)
        # Token seat ring
        d.ellipse([(sx - 31) * S, (sy - 31) * S, (sx + 31) * S, (sy + 31) * S],
                  fill=(44, 24, 22, 190), outline=(*accent, 255), width=5)
        d.ellipse([(sx - 23) * S, (sy - 23) * S, (sx + 23) * S, (sy + 23) * S],
                  outline=(255, 244, 210, 145), width=2)

    return img.resize((500, 300), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Non-Blocking Reindeer Harness Tiles (100x100, rendered at 2x)
# ---------------------------------------------------------------------------
def build_reindeer_tile(variant: str) -> Image.Image:
    S = 2
    size = 100 * S
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    palettes = {
        "base": {
            "body": (132, 86, 56, 255),
            "highlight": (176, 128, 92, 255),
            "antler": (222, 206, 178, 255),
            "harness": (224, 182, 74, 255),
            "saddle": None,
            "aura": None,
            "nose": (42, 28, 24, 255),
        },
        "flank": {
            "body": (122, 78, 52, 255),
            "highlight": (172, 126, 94, 255),
            "antler": (232, 218, 190, 255),
            "harness": (234, 192, 84, 255),
            "saddle": (152, 30, 44, 255),
            "aura": None,
            "nose": (42, 28, 24, 255),
        },
        "dasher": {
            "body": (118, 152, 182, 255),
            "highlight": (192, 232, 252, 255),
            "antler": (165, 244, 255, 255),
            "harness": (96, 236, 255, 255),
            "saddle": (34, 118, 156, 255),
            "aura": (75, 224, 255, 75),
            "nose": (210, 248, 255, 255),
        },
        "dancer": {
            "body": (146, 124, 178, 255),
            "highlight": (222, 204, 248, 255),
            "antler": (244, 226, 255, 255),
            "harness": (226, 165, 255, 255),
            "saddle": (112, 54, 158, 255),
            "aura": (196, 132, 255, 75),
            "nose": (244, 212, 255, 255),
        },
        "rudolph": {
            "body": (214, 198, 180, 255),
            "highlight": (252, 244, 232, 255),
            "antler": (255, 224, 132, 255),
            "harness": (255, 206, 86, 255),
            "saddle": (168, 24, 38, 255),
            "aura": (255, 58, 72, 95),
            "nose": (255, 36, 52, 255),
        },
    }
    p = palettes[variant]

    # Subtle radiant aura for special rescued stags
    if p["aura"]:
        d.ellipse([8 * S, 8 * S, 92 * S, 92 * S], fill=p["aura"])

    # Antlers (wide top-down crown facing north, nudged forward clear of rider square)
    for sign in (-1, 1):
        ax0, ay0 = 50 + sign * 8, 23
        ax1, ay1 = 50 + sign * 28, 12
        ax2, ay2 = 50 + sign * 38, 19
        d.line([(ax0 * S, ay0 * S), (ax1 * S, ay1 * S), (ax2 * S, ay2 * S)], fill=p["antler"], width=6)
        d.line([(ax1 * S, ay1 * S), ((50 + sign * 22) * S, 5 * S)], fill=p["antler"], width=4)
        d.line([(ax1 * S, ay1 * S), ((50 + sign * 36) * S, 9 * S)], fill=p["antler"], width=4)

    # Reindeer torso (top-down oval centered inside the 100x100 square)
    d.ellipse([30 * S, 24 * S, 70 * S, 86 * S], fill=p["body"], outline=(42, 28, 20, 255), width=4)
    d.ellipse([38 * S, 32 * S, 62 * S, 78 * S], fill=p["highlight"])

    # Tail tuft
    d.ellipse([44 * S, 81 * S, 56 * S, 93 * S], fill=(244, 240, 232, 255), outline=(72, 56, 44, 255), width=2)

    # Golden shoulder harness collar & cross-straps + D-rings at (31, 36) and (69, 36)
    d.arc([28 * S, 22 * S, 72 * S, 46 * S], start=10, end=170, fill=p["harness"], width=7)
    d.line([(32 * S, 36 * S), (68 * S, 68 * S)], fill=p["harness"], width=4)
    d.line([(68 * S, 36 * S), (32 * S, 68 * S)], fill=p["harness"], width=4)
    for rx in (31, 69):
        d.ellipse([(rx - 5) * S, (36 - 5) * S, (rx + 5) * S, (36 + 5) * S],
                  fill=(255, 228, 134, 255), outline=(88, 60, 18, 255), width=3)

    # Optional sculpted riding saddle centered at (50, 52) inside the 100x100 grid square
    if p["saddle"]:
        # Saddle blanket / pad
        d.rounded_rectangle([28 * S, 34 * S, 72 * S, 70 * S], radius=10 * S,
                            fill=p["saddle"], outline=(245, 212, 118, 255), width=4)
        # Front pommel & rear cantle bolsters
        d.rounded_rectangle([33 * S, 34 * S, 67 * S, 40 * S], radius=3 * S,
                            fill=(88, 24, 30, 255), outline=(245, 212, 118, 255), width=3)
        d.rounded_rectangle([33 * S, 64 * S, 67 * S, 70 * S], radius=3 * S,
                            fill=(88, 24, 30, 255), outline=(245, 212, 118, 255), width=3)
        # Stirrup straps & golden stirrup loops
        for sx in (22, 78):
            d.line([((30 if sx < 50 else 70) * S, 52 * S), (sx * S, 52 * S)],
                   fill=(116, 74, 32, 255), width=4)
            d.ellipse([(sx - 4) * S, 48 * S, (sx + 4) * S, 56 * S],
                      fill=(52, 34, 22, 180), outline=(245, 212, 118, 255), width=3)
        # Centered circular rider seat ring matching sleigh seat rings
        d.ellipse([(50 - 16) * S, (52 - 16) * S, (50 + 16) * S, (52 + 16) * S],
                  fill=(44, 24, 22, 175), outline=(245, 212, 118, 255), width=4)
        d.ellipse([(50 - 12) * S, (52 - 12) * S, (50 + 12) * S, (52 + 12) * S],
                  outline=(255, 244, 210, 160), width=2)

    # Head & snout facing up (north)
    d.ellipse([40 * S, 9 * S, 60 * S, 34 * S], fill=p["body"], outline=(42, 28, 20, 255), width=4)
    # Ears
    d.polygon([(40 * S, 20 * S), (30 * S, 16 * S), (38 * S, 26 * S)], fill=p["body"], outline=(42, 28, 20, 255))
    d.polygon([(60 * S, 20 * S), (70 * S, 16 * S), (62 * S, 26 * S)], fill=p["body"], outline=(42, 28, 20, 255))

    # Nose (and Rudolph's crimson beacon glow!)
    if variant == "rudolph":
        d.ellipse([30 * S, -4 * S, 70 * S, 28 * S], fill=(255, 38, 56, 130))
        d.ellipse([42 * S, 4 * S, 58 * S, 18 * S], fill=(255, 86, 98, 240))
        d.ellipse([46 * S, 7 * S, 54 * S, 15 * S], fill=(255, 232, 232, 255))
    else:
        d.ellipse([46 * S, 8 * S, 54 * S, 14 * S], fill=p["nose"])

    return img.resize((100, 100), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Circular Token Builder (Corrupted Stags & Aerial Monsters)
# ---------------------------------------------------------------------------
def build_boss_token(
    bg_col: tuple[int, int, int],
    ring_col: tuple[int, int, int],
    body_col: tuple[int, int, int],
    accent_col: tuple[int, int, int],
    mode: str,
) -> Image.Image:
    S = 2
    size = 200 * S
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Outer menacing token disc
    d.ellipse([10 * S, 10 * S, 190 * S, 190 * S], fill=(*bg_col, 245), outline=(*ring_col, 255), width=10 * S)
    d.ellipse([22 * S, 22 * S, 178 * S, 178 * S], outline=(*accent_col, 195), width=3 * S)

    if mode == "stag":
        # Jagged dark-ice antlers
        for sign in (-1, 1):
            pts = [
                ((100 + sign * 16) * S, 78 * S),
                ((100 + sign * 48) * S, 42 * S),
                ((100 + sign * 68) * S, 54 * S),
            ]
            d.line(pts, fill=(*accent_col, 255), width=10)
            d.line([((100 + sign * 42) * S, 48 * S), ((100 + sign * 44) * S, 26 * S)], fill=(*accent_col, 255), width=7)
            d.line([((100 + sign * 58) * S, 49 * S), ((100 + sign * 74) * S, 36 * S)], fill=(*accent_col, 255), width=6)

        # Stag silhouette
        d.ellipse([64 * S, 70 * S, 136 * S, 166 * S], fill=(*body_col, 255), outline=(18, 12, 24, 255), width=6)
        d.ellipse([78 * S, 46 * S, 122 * S, 96 * S], fill=(*body_col, 255), outline=(18, 12, 24, 255), width=6)
        # Glowing corrupted eyes
        for ex in (90, 110):
            d.ellipse([(ex - 5) * S, 64 * S, (ex + 5) * S, 74 * S], fill=(*ring_col, 255))
        # Embedded Obsidian Mirror-Splinter in the brow!
        splinter = [(100 * S, 40 * S), (109 * S, 60 * S), (100 * S, 72 * S), (91 * S, 60 * S)]
        d.polygon(splinter, fill=(14, 10, 22, 255), outline=(255, 80, 145, 255))
        d.line([(100 * S, 42 * S), (100 * S, 70 * S)], fill=(255, 190, 235, 230), width=3)
    else:
        # Sweeping aerial predator wings (Peryton / Mirror-Hawk)
        left_wing = [(100 * S, 92 * S), (28 * S, 52 * S), (24 * S, 104 * S), (58 * S, 134 * S), (96 * S, 114 * S)]
        right_wing = [(100 * S, 92 * S), (172 * S, 52 * S), (176 * S, 104 * S), (142 * S, 134 * S), (104 * S, 114 * S)]
        d.polygon(left_wing, fill=(*body_col, 255), outline=(*accent_col, 255))
        d.polygon(right_wing, fill=(*body_col, 255), outline=(*accent_col, 255))
        d.ellipse([82 * S, 54 * S, 118 * S, 152 * S], fill=(*body_col, 255), outline=(20, 24, 38, 255), width=5)
        # Beak & eyes
        d.polygon([(100 * S, 32 * S), (90 * S, 62 * S), (110 * S, 62 * S)], fill=(*accent_col, 255))
        for ex in (92, 108):
            d.ellipse([(ex - 4) * S, 60 * S, (ex + 4) * S, 68 * S], fill=(*ring_col, 255))

    return img.resize((200, 200), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Obstacles & Mirror-Mirage Hazards
# ---------------------------------------------------------------------------
def build_iceberg(w_px: int, h_px: int, seed: int, palette: list[tuple[int, int, int]], crack_col: tuple[int, int, int]) -> Image.Image:
    S = 2
    img = Image.new("RGBA", (w_px * S, h_px * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(seed)

    cx, cy = w_px * S / 2, h_px * S / 2
    rx, ry = w_px * S * 0.44, h_px * S * 0.42
    n = 11
    angles = np.linspace(0, 2 * math.pi, n, endpoint=False)
    outer = [
        (cx + math.cos(a) * rx * rng.uniform(0.82, 1.04), cy + math.sin(a) * ry * rng.uniform(0.82, 1.04))
        for a in angles
    ]
    mid = [
        (cx + math.cos(a + 0.15) * rx * rng.uniform(0.55, 0.75), cy + math.sin(a + 0.15) * ry * rng.uniform(0.55, 0.75))
        for a in angles
    ]
    peak = [
        (cx + math.cos(a + 0.25) * rx * rng.uniform(0.24, 0.40), cy + math.sin(a + 0.25) * ry * rng.uniform(0.24, 0.40))
        for a in angles
    ]

    d.polygon(outer, fill=(*palette[0], 250), outline=(238, 250, 255, 255))
    d.line(outer + [outer[0]], fill=(238, 250, 255, 255), width=6)
    d.polygon(mid, fill=(*palette[1], 248))
    d.polygon(peak, fill=(*palette[2], 252))

    # Facet ridges & deep fracture cracks
    for i in range(n):
        d.line([peak[i], outer[i]], fill=(*crack_col, 200), width=4)
    for _ in range(4):
        p0 = outer[int(rng.integers(0, n))]
        p1 = (cx + rng.uniform(-rx * 0.3, rx * 0.3), cy + rng.uniform(-ry * 0.3, ry * 0.3))
        p2 = outer[int(rng.integers(0, n))]
        d.line([p0, p1, p2], fill=(*crack_col, 240), width=5)

    return img.resize((w_px, h_px), Image.Resampling.LANCZOS)


def build_drifting_floe() -> Image.Image:
    S = 2
    w_px, h_px = 300, 300
    img = Image.new("RGBA", (w_px * S, h_px * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(701)
    cx, cy = w_px * S / 2, h_px * S / 2
    angles = np.linspace(0, 2 * math.pi, 14, endpoint=False)
    pts = [
        (cx + math.cos(a) * 128 * S * rng.uniform(0.84, 1.0), cy + math.sin(a) * 124 * S * rng.uniform(0.84, 1.0))
        for a in angles
    ]
    inner = [
        (cx + math.cos(a) * 102 * S * rng.uniform(0.88, 1.0), cy + math.sin(a) * 98 * S * rng.uniform(0.88, 1.0))
        for a in angles
    ]
    d.polygon(pts, fill=(142, 204, 238, 235), outline=(235, 250, 255, 255))
    d.line(pts + [pts[0]], fill=(242, 252, 255, 255), width=6)
    d.polygon(inner, fill=(224, 244, 255, 240))
    # Subtle snow footprints / flat surface cue
    d.ellipse([cx - 58 * S, cy - 42 * S, cx + 58 * S, cy + 42 * S], fill=(240, 250, 255, 190))
    return img.resize((w_px, h_px), Image.Resampling.LANCZOS)


def build_illusory_ice_wall() -> Image.Image:
    S = 2
    w_px, h_px = 400, 200
    img = Image.new("RGBA", (w_px * S, h_px * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Looks like a gleaming faceted ice wall with subtle prismatic mirror sheen
    pts = [
        (24 * S, 96 * S), (72 * S, 30 * S), (168 * S, 18 * S), (252 * S, 24 * S),
        (344 * S, 36 * S), (378 * S, 102 * S), (342 * S, 170 * S), (220 * S, 182 * S),
        (96 * S, 174 * S),
    ]
    d.polygon(pts, fill=(120, 210, 248, 220), outline=(228, 175, 255, 255))
    d.line(pts + [pts[0]], fill=(228, 175, 255, 235), width=7)
    # Mirror-facet diagonal glint bands
    for x0, col in [(70, (255, 180, 245, 110)), (160, (170, 255, 245, 125)), (250, (255, 240, 175, 110))]:
        d.polygon([(x0 * S, 24 * S), ((x0 + 52) * S, 24 * S), ((x0 + 18) * S, 176 * S), ((x0 - 34) * S, 176 * S)], fill=col)
    return img.resize((w_px, h_px), Image.Resampling.LANCZOS)


def build_obsidian_spire() -> Image.Image:
    S = 2
    w_px, h_px = 300, 300
    img = Image.new("RGBA", (w_px * S, h_px * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx, cy = 150 * S, 150 * S
    # Razor-edged obsidian star-spire
    outer = []
    for i in range(12):
        ang = i * math.pi / 6
        rad = (132 if i % 2 == 0 else 70) * S
        outer.append((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad))
    d.polygon(outer, fill=(24, 18, 36, 252), outline=(218, 92, 255, 255))
    d.line(outer + [outer[0]], fill=(218, 92, 255, 245), width=5)
    inner = [
        (cx + math.cos(i * math.pi / 3) * 56 * S, cy + math.sin(i * math.pi / 3) * 56 * S)
        for i in range(6)
    ]
    d.polygon(inner, fill=(58, 34, 88, 250), outline=(255, 180, 255, 240))
    d.ellipse([cx - 18 * S, cy - 18 * S, cx + 18 * S, cy + 18 * S], fill=(255, 92, 168, 245))
    return img.resize((w_px, h_px), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------------------
# Automated Pixel Seam Verification
# ---------------------------------------------------------------------------
def verify_seams(tiles: dict[str, Image.Image]) -> None:
    pairs = [
        ("Top(T1) == Bottom(S1)", tiles["transition1"], 0, tiles["section1"], -1),
        ("Top(S1) == Bottom(S1)", tiles["section1"], 0, tiles["section1"], -1),
        ("Bottom(T2) == Top(S1)", tiles["transition2"], -1, tiles["section1"], 0),
        ("Top(T2) == Bottom(S2)", tiles["transition2"], 0, tiles["section2"], -1),
        ("Top(S2) == Bottom(S2)", tiles["section2"], 0, tiles["section2"], -1),
        ("Bottom(T3) == Top(S2)", tiles["transition3"], -1, tiles["section2"], 0),
        ("Top(T3) == Bottom(S3)", tiles["transition3"], 0, tiles["section3"], -1),
        ("Top(S3) == Bottom(S3)", tiles["section3"], 0, tiles["section3"], -1),
        ("Bottom(T4) == Top(S3)", tiles["transition4"], -1, tiles["section3"], 0),
        ("Top(T4) == Bottom(S4)", tiles["transition4"], 0, tiles["section4"], -1),
        ("Top(S4) == Bottom(S4)", tiles["section4"], 0, tiles["section4"], -1),
        ("Bottom(Final) == Top(S4)", tiles["finalLanding"], -1, tiles["section4"], 0),
    ]
    print("\n=== Automated 9-Tile Seam Continuity Verification ===")
    for label, img_a, row_a, img_b, row_b in pairs:
        a = np.array(img_a.convert("RGB"), dtype=np.int16)[row_a]
        b = np.array(img_b.convert("RGB"), dtype=np.int16)[row_b]
        diff = np.abs(a - b)
        max_diff = int(diff.max())
        mean_diff = float(diff.mean())
        status = "PASS" if max_diff == 0 else "FAIL"
        print(f"  [{status}] {label:28s} | max_diff={max_diff} | mean_diff={mean_diff:.4f}")
        if max_diff > 0:
            raise RuntimeError(f"Seam verification failed for {label}: max_diff={max_diff}")


def main() -> None:
    ensure_dirs()
    print("Generating 4 self-looping core conveyor sections (2500x2500)...")
    s1 = build_section_1()
    s2 = build_section_2()
    s3 = build_section_3()
    s4 = build_section_4()

    print("Generating 4 seam-locked transitions + Final Landing Pad...")
    t1 = build_transition_1_snowglobe(s1)
    t2 = build_transition_between(s2, s1, H_TRANS, 502, 520, 14.0, (220, 244, 255, 130))
    t3 = build_transition_between(s3, s2, H_TRANS, 503, 780, 22.0, (232, 245, 255, 145))
    t4 = build_transition_between(s4, s3, H_TRANS, 504, 1100, 30.0, (244, 250, 255, 165))
    final_pad = build_final_landing_pad(s4)

    tiles = {
        "transition1": t1,
        "section1": s1,
        "transition2": t2,
        "section2": s2,
        "transition3": t3,
        "section3": s3,
        "transition4": t4,
        "section4": s4,
        "finalLanding": final_pad,
    }
    verify_seams(tiles)

    bg_files = {
        "transition1": "transition-1-snowglobe-edge.png",
        "section1": "section-1-outer-void.png",
        "transition2": "transition-2-into-gale.png",
        "section2": "section-2-gale-debris.png",
        "transition3": "transition-3-into-storm.png",
        "section3": "section-3-heavy-storm.png",
        "transition4": "transition-4-into-maelstrom.png",
        "section4": "section-4-maelstrom-gauntlet.png",
        "finalLanding": "final-section-landing-pad-v2.png",
    }
    print("\nSaving 9 background tiles...")
    for key, fname in bg_files.items():
        path = BG_DIR / fname
        tiles[key].save(path, "PNG", compress_level=6)
        kb = path.stat().st_size / 1024
        print(f"  Saved {path.relative_to(ROOT)} ({tiles[key].size[0]}x{tiles[key].size[1]}, {kb:.0f} KB)")

    print("\nGenerating sleigh & reindeer harness tiles...")
    build_sleigh_art().save(VEH_DIR / "sleigh-compact-5seat-v2.png", "PNG")
    build_reindeer_tile("base").save(VEH_DIR / "reindeer-base-v2.png", "PNG")
    build_reindeer_tile("flank").save(VEH_DIR / "reindeer-flank-saddle-v2.png", "PNG")
    build_reindeer_tile("dasher").save(VEH_DIR / "reindeer-dasher-v2.png", "PNG")
    build_reindeer_tile("dancer").save(VEH_DIR / "reindeer-dancer-v2.png", "PNG")
    build_reindeer_tile("rudolph").save(VEH_DIR / "reindeer-rudolph-v2.png", "PNG")

    print("Generating corrupted reindeer boss & aerial monster tokens...")
    build_boss_token((14, 24, 48), (64, 224, 255), (34, 52, 82), (140, 244, 255), "stag").save(
        TOK_DIR / "corrupted-dasher.png", "PNG"
    )
    build_boss_token((34, 16, 52), (218, 96, 255), (62, 36, 86), (236, 175, 255), "stag").save(
        TOK_DIR / "corrupted-dancer.png", "PNG"
    )
    build_boss_token((48, 12, 26), (255, 58, 92), (48, 22, 36), (255, 168, 182), "stag").save(
        TOK_DIR / "corrupted-rudolph.png", "PNG"
    )
    build_boss_token((18, 36, 62), (112, 222, 255), (84, 134, 178), (216, 246, 255), "bird").save(
        TOK_DIR / "frost-winged-peryton.png", "PNG"
    )
    build_boss_token((36, 22, 54), (232, 164, 255), (156, 176, 204), (245, 215, 255), "bird").save(
        TOK_DIR / "mirror-hawk.png", "PNG"
    )

    print("Generating obstacles & mirror-mirages...")
    build_iceberg(
        300, 200, 601, [(64, 132, 192), (138, 198, 238), (222, 244, 255)], (28, 68, 114)
    ).save(OBS_DIR / "cracked-iceberg.png", "PNG")
    build_iceberg(
        600, 300, 602, [(44, 102, 164), (118, 182, 228), (214, 240, 255)], (20, 52, 96)
    ).save(OBS_DIR / "massive-ice-shard.png", "PNG")
    build_drifting_floe().save(OBS_DIR / "drifting-ice-floe.png", "PNG")
    build_illusory_ice_wall().save(OBS_DIR / "illusory-ice-wall.png", "PNG")
    build_obsidian_spire().save(OBS_DIR / "cloaked-obsidian-spire.png", "PNG")

    print("\nAll assets generated successfully!")


if __name__ == "__main__":
    main()
