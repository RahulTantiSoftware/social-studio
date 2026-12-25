#!/usr/bin/env python3
"""
studio-qc-grid — Master Safe Area Grid Template & Non-Destructive Visual Framing QC Tool.

Generates clean Master Safe Area Grid templates (9:16 1080x1920 & 16:9 1920x1080) and
overlays translucent verification guides onto generated start frames inside `qa/` without
ever modifying production images in `ingredients/`.

Usage:
  studio-qc-grid template --aspect 9:16 --out Master_Grid_Safe_Area_9x16.png
  studio-qc-grid template --aspect 16:9 --out Master_Grid_Safe_Area_16x9.png
  studio-qc-grid check <image_or_dir> --out qa/qa_grid_check.jpg [--aspect 9:16] [--cols 4]
"""

import argparse
import glob
import math
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def load_font(size: int):
    for candidate in (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ):
        if os.path.exists(candidate):
            try:
                return ImageFont.truetype(candidate, size)
            except Exception:
                pass
    return ImageFont.load_default()


def get_grid_spec(aspect: str):
    if aspect == "16:9":
        return {
            "w": 1920,
            "h": 1080,
            # Outer action-safe 10% margins
            "outer": (192, 108, 1728, 920),
            # Strict foreground lock
            "strict": (288, 150, 1632, 870),
            # Bottom single-line subtitle reserve band
            "subtitle": (240, 895, 1680, 995),
            # Top-right channel watermark/logo reserve
            "logo": (1620, 56, 1780, 180),
            # Bottom-right YouTube timestamp pill reserve (for thumbnails/HUD)
            "yt_pill": (1690, 960, 1890, 1055),
            "label": "16:9 MASTER SAFE AREA (1920x1080)",
        }
    # Default: 9:16 Vertical Shorts/Reels/Episodes (1080x1920)
    # Matches Master_Grid_Safe_Area_Reference + MASTER_IMAGE_GENERATION_PROTOCOL
    return {
        "w": 1080,
        "h": 1920,
        # Outer safe area (776 x 1104 px)
        "outer": (152, 256, 928, 1360),
        # Conservative strict foreground lock (648 x 900 px)
        "strict": (216, 300, 864, 1200),
        # Single-line Roman Hinglish subtitle reserve band (104 px)
        "subtitle": (152, 1360, 928, 1464),
        # Top-right channel logo reserve (166 x 166 px, 90 px top clearance)
        "logo": (762, 90, 928, 256),
        "yt_pill": None,
        "label": "9:16 MASTER SAFE AREA (1080x1920)",
    }


def draw_safe_overlay(base_img: Image.Image, aspect: str, caption: str = "") -> Image.Image:
    spec = get_grid_spec(aspect)
    tw, th = spec["w"], spec["h"]
    img = base_img.convert("RGBA")
    if img.size != (tw, th):
        img = img.resize((tw, th), Image.Resampling.LANCZOS)

    overlay = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)

    ox1, oy1, ox2, oy2 = spec["outer"]
    sx1, sy1, sx2, sy2 = spec["strict"]
    sub_x1, sub_y1, sub_x2, sub_y2 = spec["subtitle"]
    lx1, ly1, lx2, ly2 = spec["logo"]

    # Lightly shade outside-safe margins so spillover is immediately obvious
    margin_shade = (12, 16, 24, 95)
    d.rectangle([0, 0, tw, oy1], fill=margin_shade)
    d.rectangle([0, oy2, tw, th], fill=margin_shade)
    d.rectangle([0, oy1, ox1, oy2], fill=margin_shade)
    d.rectangle([ox2, oy1, tw, oy2], fill=margin_shade)

    # Outer safe area border (Emerald)
    d.rectangle([ox1, oy1, ox2, oy2], outline=(16, 220, 140, 235), width=4)
    # Conservative strict foreground lock (Cyan dashed-look solid)
    d.rectangle([sx1, sy1, sx2, sy2], outline=(56, 189, 248, 235), width=4)
    # Subtitle reserve band (Amber translucent fill + border)
    d.rectangle([sub_x1, sub_y1, sub_x2, sub_y2], fill=(245, 158, 11, 55), outline=(251, 191, 36, 240), width=4)
    # Top-right logo reserve (Magenta/Red translucent fill + border)
    d.rectangle([lx1, ly1, lx2, ly2], fill=(239, 68, 68, 70), outline=(248, 113, 113, 245), width=4)

    if spec.get("yt_pill"):
        px1, py1, px2, py2 = spec["yt_pill"]
        d.rectangle([px1, py1, px2, py2], fill=(239, 68, 68, 85), outline=(248, 113, 113, 245), width=3)

    f_big = load_font(30 if aspect == "9:16" else 28)
    f_med = load_font(22 if aspect == "9:16" else 20)

    d.text((ox1 + 12, oy1 + 10), f"OUTER SAFE ({ox1},{oy1})-({ox2},{oy2})", fill=(16, 245, 160, 255), font=f_med)
    d.text((sx1 + 12, sy1 + 10), f"STRICT FG ({sx1},{sy1})-({sx2},{sy2})", fill=(125, 211, 252, 255), font=f_med)
    d.text((sub_x1 + 14, sub_y1 + 32), "SINGLE-LINE SUBTITLE RESERVE (KEEP CLEAR)", fill=(254, 240, 138, 255), font=f_med)
    d.text((lx1 + 12, ly1 + 66), "LOGO ZONE", fill=(254, 202, 202, 255), font=f_med)

    if caption:
        d.rectangle([0, 0, tw, 56], fill=(10, 14, 22, 210))
        d.text((20, 12), caption[:64], fill=(255, 255, 255, 255), font=f_big)

    return Image.alpha_composite(img, overlay).convert("RGB")


def cmd_template(args):
    spec = get_grid_spec(args.aspect)
    bg = Image.new("RGBA", (spec["w"], spec["h"]), (16, 22, 32, 255))
    out_img = draw_safe_overlay(bg, args.aspect, caption=spec["label"])
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_img.save(str(out_path))
    print(f"[studio-qc-grid] Saved {args.aspect} template ({spec['w']}x{spec['h']}) -> {out_path}")


def collect_images(target: str):
    p = Path(target)
    exts = {".png", ".jpg", ".jpeg", ".webp"}
    if p.is_file():
        return [p]
    if p.is_dir():
        files = sorted(
            [f for f in p.iterdir() if f.is_file() and f.suffix.lower() in exts and not f.name.startswith(".")]
        )
        return files
    return [Path(m) for m in sorted(glob.glob(target)) if Path(m).suffix.lower() in exts]


def cmd_check(args):
    files = collect_images(args.input)
    if not files:
        print(f"[studio-qc-grid] ERROR: No images found at {args.input}", file=sys.stderr)
        sys.exit(1)

    aspect = args.aspect
    if aspect == "auto":
        with Image.open(files[0]) as sample:
            aspect = "16:9" if sample.width >= sample.height else "9:16"

    spec = get_grid_spec(aspect)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if len(files) == 1:
        with Image.open(files[0]) as im:
            checked = draw_safe_overlay(im, aspect, caption=f"{files[0].name} ({im.width}x{im.height})")
        checked.save(str(out_path), quality=92)
        print(f"[studio-qc-grid] Verified 1 image ({aspect}) -> {out_path}")
        return

    cols = max(1, min(args.cols, len(files)))
    rows = math.ceil(len(files) / cols)
    tile_w = 540 if aspect == "9:16" else 640
    tile_h = int(round(tile_w * (spec["h"] / spec["w"])))
    sheet = Image.new("RGB", (cols * tile_w, rows * tile_h), (10, 14, 22))

    for idx, f in enumerate(files):
        with Image.open(f) as im:
            checked = draw_safe_overlay(im, aspect, caption=f"{f.name} ({im.width}x{im.height})")
        thumb = checked.resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        r, c = divmod(idx, cols)
        sheet.paste(thumb, (c * tile_w, r * tile_h))

    sheet.save(str(out_path), quality=90)
    print(f"[studio-qc-grid] Built {len(files)}-frame {aspect} Safe Area QC sheet ({cols}x{rows}) -> {out_path}")


def main():
    parser = argparse.ArgumentParser(prog="studio-qc-grid", description="Master Safe Area Grid QC Tool")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_tpl = sub.add_parser("template", help="Generate blank Master Safe Area Grid template PNG")
    p_tpl.add_argument("--aspect", choices=["9:16", "16:9"], default="9:16")
    p_tpl.add_argument("--out", required=True)
    p_tpl.set_defaults(func=cmd_template)

    p_chk = sub.add_parser("check", help="Overlay non-destructive Safe Area guides onto image(s) into qa/")
    p_chk.add_argument("input", help="Single image path, directory, or glob")
    p_chk.add_argument("--out", required=True, help="Output QC image or contact sheet path")
    p_chk.add_argument("--aspect", choices=["auto", "9:16", "16:9"], default="auto")
    p_chk.add_argument("--cols", type=int, default=4)
    p_chk.set_defaults(func=cmd_check)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
