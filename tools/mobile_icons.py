#!/usr/bin/env python3
# Copyright © 2026 Wayne Davies. Free software under the GNU General Public License, version 3 or later.
# See LICENSE for the full text.
# SPDX-License-Identifier: GPL-3.0-or-later
"""The mobile app's icons, from design/icon.png, into the generated iOS and Android projects.

iOS rounds the corners itself, so its icon runs to the edges and has no transparency. Android crops an
adaptive icon to its own shape: the same square, with the mark kept inside the part that's always shown.
Run it with `make mobile-icons`."""

import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent.parent
APP = HERE / "mobile" / "src-tauri"
IOS = APP / "gen" / "apple" / "Assets.xcassets" / "AppIcon.appiconset"
RES = APP / "gen" / "android" / "app" / "src" / "main" / "res"
SIZE = 1024


def full():
    """The icon's rounded square, filled out to the corners with its own background."""
    im = Image.open(HERE / "design" / "icon.png").convert("RGBA")
    box = im.getchannel("A").point(lambda a: 255 if a > 250 else 0).getbbox()
    square = im.crop(box).resize((SIZE, SIZE), Image.LANCZOS)
    # The background shades from top to bottom: a column of it, beside the mark and clear of the
    # rounded corners, drawn across; then the mark on it.
    x, top, foot = round(SIZE * 0.13), round(SIZE * 0.03), round(SIZE * 0.97)
    column = square.crop((x, 0, x + 1, SIZE))
    for y in (*range(top), *range(foot, SIZE)):
        column.putpixel((0, y), column.getpixel((0, min(max(y, top), foot - 1))))
    out = column.resize((SIZE, SIZE))
    box = (round(SIZE * 0.14), round(SIZE * 0.1), round(SIZE * 0.86), round(SIZE * 0.9))
    out.paste(square.crop(box), box)
    return out.convert("RGB"), column.getpixel((0, SIZE // 2))[:3]


def main():
    icon, bg = full()
    with tempfile.TemporaryDirectory() as d:
        src, fore, spec = Path(d, "icon.png"), Path(d, "fore.png"), Path(d, "icons.json")
        icon.save(src)
        icon.save(fore)
        colour = "#{:02x}{:02x}{:02x}".format(*bg)
        spec.write_text(json.dumps({"default": "icon.png", "bg_color": colour, "android_fg": "fore.png"}))
        tauri = HERE / "node_modules" / ".bin" / "tauri"
        subprocess.run([tauri, "icon", spec, "-o", Path(d, "out"), "--ios-color", colour], cwd=APP, check=True, capture_output=True)
        for png in Path(d, "out", "ios").glob("*.png"):
            Image.open(png).convert("RGB").save(IOS / png.name)
        shutil.copytree(Path(d, "out", "android"), RES, dirs_exist_ok=True)
        # The launcher shows the middle two thirds, so the mark is drawn at 58% on the same ground.
        for png in RES.glob("mipmap-*/ic_launcher_foreground.png"):
            n = Image.open(png).width
            fore = icon.resize((n, n), Image.LANCZOS)
            ground = fore.crop((0, 0, 1, n)).resize((n, n))
            m = round(n * 0.58)
            ground.paste(icon.resize((m, m), Image.LANCZOS), ((n - m) // 2, (n - m) // 2))
            ground.save(png)


if __name__ == "__main__":
    main()
