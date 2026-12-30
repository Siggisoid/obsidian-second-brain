# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""A GIF from a video. "ab Sekunde 5", "10 Sekunden lang", "klein", "groß" and "mit 15 Bildern" count."""
import json
import re
from pathlib import Path

import av
from PIL import Image

order = json.loads(Path("order.json").read_text(encoding="utf-8"))
wish = order["wish"].casefold()


def number(pattern: str, usual: float) -> float:
    hit = re.search(pattern, wish)
    return float(hit[1].replace(",", ".")) if hit else usual


start = number(r"(?:ab|von|bei)(?: der)?(?: sekunde)? (\d+(?:[.,]\d+)?)", 0)
length = min(20.0, number(r"(\d+(?:[.,]\d+)?) ?(?:sekunden|sek|s)\b", 6))
rate = min(24.0, max(4.0, number(r"(\d+) (?:bilder|fps)", 12)))
side = 320 if "klein" in wish else 720 if "groß" in wish else 480
frames, due = [], start
with av.open(order["file"]) as video:
    stream = video.streams.video[0]
    for frame in video.decode(stream):
        at = float(frame.time or 0)
        if at >= start + length:
            break
        if at + 1e-3 >= due:
            picture = frame.to_image()
            picture.thumbnail((side, side))
            frames.append(picture)
            due += 1 / rate
if not frames:
    raise SystemExit("Das Video ist kürzer.")
sheet = Image.new("RGB", (frames[0].width, frames[0].height * min(8, len(frames))))
for i in range(min(8, len(frames))):
    sheet.paste(frames[i * len(frames) // min(8, len(frames))], (0, i * frames[0].height))
colours = sheet.quantize(256, method=Image.Quantize.MEDIANCUT)  # the same colours in every frame, so nothing flickers
frames = [f.quantize(palette=colours, dither=Image.Dither.FLOYDSTEINBERG) for f in frames]
target = Path(order["file"]).with_suffix(".gif")
frames[0].save(target, save_all=True, append_images=frames[1:], duration=round(1000 / rate), loop=0, optimize=True)
print(f"Das GIF ist fertig, Sir: {len(frames) / rate:.0f} Sekunden, {target.stat().st_size / 1e6:.1f} Megabyte.")
