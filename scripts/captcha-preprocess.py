#!/usr/bin/env python3
"""Pre-process a CAPTCHA image for OCR (Pillow): upscale, autocontrast, clean, add border.
Usage: captcha-preprocess.py <input> <output> [mode]
Modes: 0 = auto (upscale+autocontrast+border), 1 = +threshold, 2 = inverted
Exits 0 on success; exit 2 if Pillow is unavailable.
"""
import sys

try:
    from PIL import Image, ImageOps, ImageFilter
except Exception as exc:  # pragma: no cover
    sys.stderr.write(f"PIL unavailable: {exc}\n")
    sys.exit(2)


def main() -> int:
    if len(sys.argv) < 3:
        return 1
    src, dst = sys.argv[1], sys.argv[2]
    mode = int(sys.argv[3]) if len(sys.argv) > 3 else 0
    try:
        im = Image.open(src)
        im = im.convert("L")
        w, h = im.size
        # upscale small captchas to a comfortable OCR size
        factor = 4 if max(w, h) < 160 else 3 if max(w, h) < 260 else 2
        im = im.resize((w * factor, h * factor), Image.LANCZOS)
        im = ImageOps.autocontrast(im)
        im = im.filter(ImageFilter.MedianFilter(3))
        if mode == 1:
            # binarise: dark text on white background
            im = im.point(lambda p: 255 if p > 165 else 0)
        elif mode == 2:
            # light text on dark background -> invert
            im = ImageOps.invert(im)
            im = ImageOps.autocontrast(im)
        im = ImageOps.expand(im, border=24, fill=255)
        im.save(dst)
        return 0
    except Exception as exc:  # pragma: no cover
        sys.stderr.write(f"preprocess failed: {exc}\n")
        return 1


if __name__ == "__main__":
    sys.exit(main())
