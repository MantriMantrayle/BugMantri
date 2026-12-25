#!/usr/bin/env python3
"""Font-based CAPTCHA image generator (Pillow). Used by the lab server and the
solver self-test; falls back to scripts/captcha-png.mjs when Pillow/fonts are missing.
Usage: captcha-gen.py <outfile|-> [4-digit-code]
Prints JSON: {"code": "...", "path": "..."} or {"code": "...", "base64": "..."}
"""
import sys
import os
import json
import random
import io

try:
    from PIL import Image, ImageDraw, ImageFont
except Exception as exc:  # Pillow not installed
    sys.stderr.write(f"PIL unavailable: {exc}\n")
    sys.exit(2)

FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
]


def main() -> int:
    out = sys.argv[1] if len(sys.argv) > 1 else "-"
    fixed = sys.argv[2] if len(sys.argv) > 2 else ""
    if not (len(fixed) == 4 and fixed.isdigit()):
        fixed = "".join(str(random.randint(0, 9)) for _ in range(4))
    font_path = next((p for p in FONT_CANDIDATES if os.path.exists(p)), None)
    if not font_path:
        sys.stderr.write("no usable TTF font found\n")
        return 2
    width, height = 228, 84
    img = Image.new("RGB", (width, height), (252, 252, 253))
    draw = ImageDraw.Draw(img)
    font = ImageFont.truetype(font_path, 50)
    x = 16
    for ch in fixed:
        y = 10 + random.randint(-3, 3)
        draw.text((x, y), ch, font=font, fill=(12, 12, 16))
        x += 44 + random.randint(-3, 4)
    # faint noise lines (kept light so OCR stays reliable)
    for _ in range(3):
        draw.line(
            [(random.randint(0, width), random.randint(0, height)), (random.randint(0, width), random.randint(0, height))],
            fill=(205, 205, 212),
            width=1,
        )
    if out and out != "-":
        img.save(out)
        print(json.dumps({"code": fixed, "path": out}))
    else:
        buf = io.BytesIO()
        img.save(buf, "PNG")
        import base64
        print(json.dumps({"code": fixed, "base64": base64.b64encode(buf.getvalue()).decode()}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
