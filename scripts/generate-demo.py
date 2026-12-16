"""Create small synthetic clips for trying Pianke without touching personal media."""
from __future__ import annotations

import math
import random
import subprocess
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1] / "demo-media"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
FONT = r"C:\Windows\Fonts\simkai.ttf" if Path(r"C:\Windows\Fonts\simkai.ttf").exists() else None


def gradient(top: tuple[int, int, int], bottom: tuple[int, int, int], width=720, height=1280) -> Image.Image:
    stops = np.array([top, bottom], dtype=np.float32)
    t = np.linspace(0, 1, height, dtype=np.float32)[:, None, None]
    rows = stops[0] * (1 - t) + stops[1] * t
    array = np.repeat(rows, width, axis=1)
    return Image.fromarray(np.uint8(np.clip(array, 0, 255)), "RGB")


def finish(image: Image.Image, caption: str, sub: str) -> Image.Image:
    width, height = image.size
    grain = np.random.default_rng(4).normal(0, 2.1, (height, width, 1))
    pixels = np.clip(np.asarray(image.convert("RGB"), dtype=np.float32) + grain, 0, 255).astype(np.uint8)
    image = Image.fromarray(pixels, "RGB").convert("RGBA")
    overlay = Image.new("RGBA", image.size)
    draw = ImageDraw.Draw(overlay)
    draw.rectangle((0, int(height * 0.55), width, height), fill=(4, 7, 15, 38))
    draw.rectangle((0, height - 250, width, height), fill=(4, 6, 12, 88))
    return Image.alpha_composite(image, overlay).convert("RGB")


def sunset(width=720, height=1280):
    im = gradient((49, 47, 99), (246, 135, 112), width, height).convert("RGBA")
    glow = Image.new("RGBA", (width, height)); d = ImageDraw.Draw(glow)
    cx, cy = int(width * 0.70), int(height * 0.36)
    for radius in range(250, 20, -12):
        alpha = int(2 + (250 - radius) * 0.12)
        d.ellipse((cx-radius*2, cy-radius*2, cx+radius*2, cy+radius*2), fill=(255, 194, 139, min(alpha, 45)))
    glow = glow.filter(ImageFilter.GaussianBlur(28)); im = Image.alpha_composite(im, glow)
    d = ImageDraw.Draw(im); d.ellipse((cx-70, cy-70, cx+70, cy+70), fill=(255, 232, 184, 255))
    sea_y = int(height * 0.56)
    d.rectangle((0, sea_y, width, height), fill=(38, 48, 92, 210))
    for y in range(sea_y, height, 8):
        strength = max(0, 1 - abs(y - (sea_y + 130)) / (height - sea_y))
        d.line((cx - int(90*strength) - 12, y, cx + int(90*strength) + 12, y), fill=(255, 187, 137, int(35 + 110*strength)), width=2)
    d.polygon([(0, sea_y), (0, sea_y-115), (150, sea_y-55), (295, sea_y-150), (465, sea_y-32), (width, sea_y-105), (width, sea_y)], fill=(35, 35, 67, 255))
    return finish(im, "海边的傍晚", "潮水慢慢退去，天色刚好")


def mountains(width=720, height=1280):
    rng = random.Random(12)
    im = gradient((202, 224, 224), (239, 218, 194), width, height).convert("RGBA")
    d = ImageDraw.Draw(im)
    d.ellipse((width-235, 135, width-95, 275), fill=(255, 242, 207, 205))
    colors = [(98, 128, 135), (75, 111, 121), (48, 86, 99), (29, 63, 75), (19, 46, 55)]
    for layer, color in enumerate(colors):
        base = int(height * (0.43 + layer * 0.095))
        points = [(0, height)]
        for x in range(0, width + 50, 45):
            ridge = math.sin(x * (0.010 + layer * .002) + layer * 1.8) * (75 - layer * 8) + rng.randint(-20, 20)
            points.append((x, base + ridge + layer * 22))
        points.extend([(width, height)])
        d.polygon(points, fill=(*color, 240 - layer * 4))
        fog = Image.new("RGBA", (width, height)); fd = ImageDraw.Draw(fog)
        fy = base + 55
        fd.ellipse((-160, fy-30, width+160, fy+80), fill=(238, 224, 208, 58))
        im = Image.alpha_composite(im, fog.filter(ImageFilter.GaussianBlur(24))); d = ImageDraw.Draw(im)
    return finish(im, "山雾慢慢散开", "清晨六点，山谷还没有醒")


def summer(width=720, height=1280):
    rng = random.Random(7)
    im = gradient((28, 83, 103), (123, 169, 150), width, height).convert("RGBA")
    glow = Image.new("RGBA", (width, height)); d = ImageDraw.Draw(glow)
    d.ellipse((width-280, -100, width+140, 320), fill=(255, 229, 161, 95))
    im = Image.alpha_composite(im, glow.filter(ImageFilter.GaussianBlur(55))); d = ImageDraw.Draw(im)
    for layer, color in enumerate([(31, 88, 84, 210), (17, 66, 65, 235), (10, 45, 46, 255)]):
        pts = [(0, height), (0, height-430+layer*80)]
        for x in range(0, width+40, 20):
            pts.append((x, height-430+layer*80 + math.sin(x*.019+layer)*16 + rng.randint(-4, 4)))
        pts.extend([(width, height)]); d.polygon(pts, fill=color)
    for _ in range(32):
        x, y, r = rng.randint(20, width-20), rng.randint(330, height-420), rng.randint(2, 6)
        d.ellipse((x-r, y-r, x+r, y+r), fill=(255, 229, 153, rng.randint(90, 190)))
    return finish(im, "夏夜的风", "草叶记得那年说过的话")


def rain(width=720, height=1280):
    rng = random.Random(33)
    im = gradient((9, 17, 38), (29, 42, 69), width, height).convert("RGBA")
    bokeh = Image.new("RGBA", (width, height)); d = ImageDraw.Draw(bokeh)
    colors = [(255, 169, 91), (104, 190, 228), (250, 105, 115), (243, 221, 162), (122, 128, 238)]
    for _ in range(24):
        x, y, r = rng.randint(0, width), rng.randint(60, height-230), rng.randint(30, 100)
        d.ellipse((x-r, y-r, x+r, y+r), fill=(*rng.choice(colors), rng.randint(18, 55)))
    im = Image.alpha_composite(im, bokeh.filter(ImageFilter.GaussianBlur(13))); d = ImageDraw.Draw(im)
    for _ in range(130):
        x, y, length = rng.randint(-90, width+40), rng.randint(-30, height), rng.randint(15, 55)
        d.line((x, y, x-16, y+length), fill=(185, 219, 240, rng.randint(25, 95)), width=rng.choice([1, 1, 2]))
    return finish(im, "雨落在窗上", "今晚不出门，也很好")


def city(width=720, height=1280):
    rng = random.Random(23)
    im = gradient((24, 27, 58), (120, 63, 92), width, height).convert("RGBA")
    d = ImageDraw.Draw(im); horizon = int(height*.67)
    for layer, shade in enumerate([(34, 36, 65), (22, 25, 45), (12, 16, 29)]):
        x = -15
        while x < width:
            bw = rng.randint(48, 105); bh = rng.randint(120, 340 - layer*25)
            top = horizon - bh + layer*95; d.rectangle((x, top, x+bw, height), fill=(*shade, 255))
            for wy in range(top+18, min(horizon+layer*50, height-150), 22):
                for wx in range(x+9, x+bw-7, 15):
                    if rng.random() < .31: d.rectangle((wx, wy, wx+5, wy+8), fill=(*rng.choice([(255, 202, 124, 205), (132, 199, 211, 155)]),))
            x += bw + rng.randint(4, 15)
    return finish(im, "城市的灯", "总有一盏，是留给你的")


def make_clip(name: str, frame: Image.Image, folder: str, seconds: int = 12, codec="libx264", ext="mp4", landscape=False):
    target = ROOT / folder / f"{name}.{ext}"
    target.parent.mkdir(parents=True, exist_ok=True)
    still = ROOT / f"{name}.png"
    if landscape:
        frame = frame.transpose(Image.Transpose.ROTATE_90)
    frame.save(still)
    width, height = frame.size
    fps = 30
    frames = seconds * fps
    zoom = f"zoompan=z='min(zoom+0.00045,1.065)':x='iw/2-(iw/zoom/2)+sin(on/90)*5':y='ih/2-(ih/zoom/2)+cos(on/110)*5':d={frames}:s={width}x{height}:fps={fps}"
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-loop", "1", "-i", str(still), "-f", "lavfi", "-i", f"sine=frequency=196:sample_rate=48000:duration={seconds}", "-vf", zoom, "-t", str(seconds), "-c:v", codec, "-preset", "ultrafast", "-crf", "29", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "96k", "-ar", "48000", "-af", "volume=0.025", "-shortest", "-movflags", "+faststart", str(target)]
    if codec == "libx265":
        cmd[cmd.index("-preset"):cmd.index("-preset")] = ["-tag:v", "hvc1", "-x265-params", "log-level=error"]
    subprocess.run(cmd, check=True)
    still.unlink(missing_ok=True)
    print(target.relative_to(ROOT), target.stat().st_size)


if __name__ == "__main__":
    ROOT.mkdir(exist_ok=True)
    make_clip("海边的傍晚", sunset(), "旅行", 14)
    make_clip("山雾慢慢散开", mountains(), "旅行", 16)
    make_clip("夏夜的风", summer(), "生活", 11)
    make_clip("雨落在窗上", rain(), "生活", 13, ext="mkv")
    make_clip("城市的灯", city(width=1280, height=720), "生活", 12)
    make_clip("回家的路", sunset().transpose(Image.Transpose.FLIP_LEFT_RIGHT), "旧时光", 10, codec="libx265", ext="mov")
