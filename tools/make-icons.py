#!/usr/bin/env python3
"""Generate per-format icons for ONLYOFFICE Personal Opener.

Outputs:
  assets/icons/docx.ico | xlsx.ico | pptx.ico   (16/24/32/48/64/128/256)
  assets/icons/docx.png | xlsx.png | pptx.png   (256 px preview)
  web/icons/docx.svg    | xlsx.svg  | pptx.svg  (UI badge + tab icon)

The three icons share one visual language: a white document sheet on a
rounded, vertically graded square; the inner glyph tells the format apart
(text lines / grid / slide).  Colours match the web UI badge colours.

Run:  python tools/make-icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ICO_DIR = ROOT / "assets" / "icons"
SVG_DIR = ROOT / "web" / "icons"
MASTER = 1024

# top colour, bottom colour, glyph colour, glyph kind
VARIANTS = {
    "docx": ("#4C86F5", "#1B4FBF", "#2F6FED", "text"),
    "xlsx": ("#1E9A5F", "#0C5634", "#16794A", "grid"),
    "pptx": ("#D2691E", "#8A3D05", "#B45309", "slide"),
}


def hex_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def vertical_gradient(size, top, bottom):
    """Return an RGB image with a smooth top->bottom gradient."""
    top_rgb, bottom_rgb = hex_rgb(top), hex_rgb(bottom)
    column = Image.new("RGB", (1, size))
    pixels = column.load()
    for y in range(size):
        t = y / (size - 1)
        pixels[0, y] = tuple(
            round(top_rgb[c] + (bottom_rgb[c] - top_rgb[c]) * t) for c in range(3)
        )
    return column.resize((size, size), Image.Resampling.NEAREST)


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius, fill=255)
    return mask


def draw_glyph(draw, kind, colour, s):
    """Draw the inner glyph inside the page (coordinates in a 1024 box)."""
    if kind == "text":
        bars = [
            (336, 330, 688, 374),
            (336, 424, 688, 468),
            (336, 518, 600, 562),
        ]
        for x0, y0, x1, y1 in bars:
            draw.rounded_rectangle((x0, y0, x1, y1), 22, fill=colour)
    elif kind == "grid":
        # Outer table plus one inner row and column.
        box = (336, 322, 688, 606)
        draw.rounded_rectangle(box, 26, outline=colour, width=30)
        draw.rectangle((336, 450, 688, 478), fill=colour)
        draw.rectangle((498, 322, 526, 606), fill=colour)
    elif kind == "slide":
        # Presentation screen on a stand, with a title and body line.
        draw.rounded_rectangle((334, 312, 690, 556), 26, outline=colour, width=30)
        draw.rounded_rectangle((392, 360, 632, 402), 21, fill=colour)
        draw.rounded_rectangle((392, 450, 556, 486), 18, fill=colour)
        draw.rectangle((496, 556, 528, 618), fill=colour)
        draw.rounded_rectangle((402, 608, 622, 640), 16, fill=colour)


def render_master(entry):
    top, bottom, glyph, kind = entry
    canvas = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    canvas.paste(vertical_gradient(MASTER, top, bottom), (0, 0), rounded_mask(MASTER, 224))

    # Soft drop shadow under the page.
    shadow = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (258, 206, 766, 872), 44, fill=(0, 0, 0, 90)
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(16))
    canvas.alpha_composite(shadow)

    page = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    draw = ImageDraw.Draw(page)
    draw.rounded_rectangle((248, 180, 776, 848), 40, fill=(255, 255, 255, 255))
    # Folded bottom-right corner.
    fold = (680, 848, 776, 752)
    draw.polygon([(680, 848), (680, 752), (776, 752)], fill=(222, 228, 240, 255))
    canvas.alpha_composite(page)

    glyph_layer = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    draw_glyph(ImageDraw.Draw(glyph_layer), kind, hex_rgb(glyph) + (255,), MASTER)
    canvas.alpha_composite(glyph_layer)
    return canvas


SVG_TEMPLATE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="{label}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{top}"/>
      <stop offset="1" stop-color="{bottom}"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#bg)"/>
  <path d="M15 12.5a2 2 0 0 1 2-2h22.5l9.5 9.5v31a2 2 0 0 1-2 2H17a2 2 0 0 1-2-2z" fill="#fff"/>
  <path d="M39.5 10.5v7.5a2 2 0 0 0 2 2H49z" fill="{fold}"/>
  <g fill="{glyph}">
{glyph_svg}
  </g>
</svg>
"""


def svg_glyph(kind, colour):
    if kind == "text":
        return (
            "    <rect x=\"21\" y=\"21\" width=\"22\" height=\"2.6\" rx=\"1.3\"/>\n"
            "    <rect x=\"21\" y=\"27\" width=\"22\" height=\"2.6\" rx=\"1.3\"/>\n"
            "    <rect x=\"21\" y=\"33\" width=\"15\" height=\"2.6\" rx=\"1.3\"/>"
        )
    if kind == "grid":
        return (
            f"    <path d=\"M21 20.5h20.5v21.5H21z\" fill=\"none\" stroke=\"{colour}\" stroke-width=\"2.4\" stroke-linejoin=\"round\"/>\n"
            f"    <path d=\"M21 31h20.5M31 20.5v21.5\" fill=\"none\" stroke=\"{colour}\" stroke-width=\"2.4\"/>"
        )
    return (
        f"    <rect x=\"21\" y=\"20\" width=\"21\" height=\"15\" rx=\"1.8\" fill=\"none\" stroke=\"{colour}\" stroke-width=\"2.4\"/>\n"
        "    <rect x=\"24.6\" y=\"23.5\" width=\"10\" height=\"2.2\" rx=\"1.1\"/>\n"
        "    <rect x=\"24.6\" y=\"28\" width=\"6.5\" height=\"2.2\" rx=\"1.1\"/>\n"
        f"    <path d=\"M31.5 35v4M26.8 39.6h9.4\" fill=\"none\" stroke=\"{colour}\" stroke-width=\"2.4\" stroke-linecap=\"round\"/>"
    )


def main():
    ICO_DIR.mkdir(parents=True, exist_ok=True)
    SVG_DIR.mkdir(parents=True, exist_ok=True)

    for name, entry in VARIANTS.items():
        top, bottom, glyph, kind = entry
        master = render_master(entry)

        ico_path = ICO_DIR / f"{name}.ico"
        master.save(
            ico_path,
            format="ICO",
            sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
        )
        master.resize((256, 256), Image.Resampling.LANCZOS).save(ICO_DIR / f"{name}.png")

        svg = SVG_TEMPLATE.format(
            label=name.upper(),
            top=top,
            bottom=bottom,
            fold="#D8DEEA",
            glyph=glyph,
            glyph_svg=svg_glyph(kind, glyph),
        )
        (SVG_DIR / f"{name}.svg").write_text(svg, encoding="utf-8")

        print(f"{name}: {ico_path.relative_to(ROOT)} ({ico_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
