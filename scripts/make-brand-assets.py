#!/usr/bin/env python3
"""
Build the neutral default brand assets in public/brand/ (SVG). PNG renders are made by
scripts/make-brand-assets.mjs (sharp) from these SVGs.

The default mark is four square tiles on a 100-unit grid, the last one in the signal accent.
The horizontal wordmark sets DEFAULT_WORDMARK in the static print heading face, converted to
outlines (fontTools) so the SVG renders identically without any font installed.

An organisation's uploaded logo (Settings / Brand kit) replaces these at runtime; the shell
shows the configurable APP_NAME as text next to the mark.

Usage: python3 scripts/make-brand-assets.py && node scripts/make-brand-assets.mjs
"""
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "brand"
FONT = ROOT / "src" / "modules" / "render" / "assets" / "fonts" / "KW-Bricolage-Heading.ttf"

DEFAULT_WORDMARK = "Team Portal"
INK = "#111214"
NIGHT = "#0C0D0F"
PAPER = "#F2EEE6"
SIGNAL = "#FF5A1F"

TILE = 46
GAP = 8
TILES = [(0, 0), (TILE + GAP, 0), (0, TILE + GAP), (TILE + GAP, TILE + GAP)]


def mark_group(tile: str, accent: str, x: float = 0, y: float = 0, scale: float = 1) -> str:
    rects = []
    for i, (tx, ty) in enumerate(TILES):
        fill = accent if i == 3 else tile
        rects.append(f'<rect x="{tx}" y="{ty}" width="{TILE}" height="{TILE}" fill="{fill}"/>')
    return f'<g class="kw-mark" transform="translate({x:g} {y:g}) scale({scale:g})">{"".join(rects)}</g>'


def svg(view_w: float, view_h: float, body: str, title: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {view_w:g} {view_h:g}" role="img" aria-labelledby="t">'
        f'<title id="t">{title}</title>{body}</svg>\n'
    )


def text_path(text: str, size: float):
    """Outline `text` at `size` units; returns (path d, advance width, cap height)."""
    font = TTFont(FONT)
    glyph_set = font.getGlyphSet()
    cmap = font.getBestCmap()
    upm = font["head"].unitsPerEm
    scale = size / upm
    cap = getattr(font["OS/2"], "sCapHeight", 0) or int(upm * 0.7)
    pen = SVGPathPen(glyph_set)
    x = 0.0
    for ch in text:
        name = cmap.get(ord(ch))
        if name is None:
            continue
        g = glyph_set[name]
        # Flip y (font units are y-up) and place on a baseline at y = 0.
        g.draw(TransformPen(pen, (scale, 0, 0, -scale, x, 0)))
        x += g.width * scale
    return pen.getCommands(), x, cap * scale


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    title = DEFAULT_WORDMARK

    # Marks (100 x 100).
    for name, tile, accent in [
        ("logo-mark-light", INK, SIGNAL),
        ("logo-mark-dark", PAPER, SIGNAL),
        ("logo-mark-mono-ink", INK, INK),
        ("logo-mark-mono-paper", PAPER, PAPER),
    ]:
        (OUT / f"{name}.svg").write_text(svg(100, 100, mark_group(tile, accent), title))

    # Favicon / app icon: the dark mark on a night square.
    favicon = svg(136, 136, f'<rect width="136" height="136" fill="{NIGHT}"/>' + mark_group(PAPER, SIGNAL, 22, 22, 0.92), title)
    (OUT / "favicon.svg").write_text(favicon)
    (ROOT / "public" / "favicon.svg").write_text(favicon)
    (ROOT / "src" / "app" / "icon.svg").write_text(favicon)

    # Horizontal wordmark: mark (100 high) + 28 gap + outlined text with cap height ~ 56.
    size = 80.0
    d, advance, cap = text_path(DEFAULT_WORDMARK, size)
    text_x = 100 + 28
    baseline = 50 + cap / 2
    width = text_x + advance + 2
    for name, tile, ink, bg in [
        ("logo-horizontal-light", INK, INK, None),
        ("logo-horizontal-dark", PAPER, PAPER, None),
        ("logo-horizontal-light-bg", INK, INK, PAPER),
        ("logo-horizontal-dark-bg", PAPER, PAPER, NIGHT),
    ]:
        pad = 40 if bg else 0
        body = ""
        if bg:
            body += f'<rect width="{width + 2 * pad:g}" height="{100 + 2 * pad:g}" fill="{bg}"/>'
        body += mark_group(tile, SIGNAL, pad, pad)
        body += f'<path transform="translate({text_x + pad:g} {baseline + pad:.2f})" fill="{ink}" d="{d}"/>'
        (OUT / f"{name}.svg").write_text(svg(round(width + 2 * pad, 2), 100 + 2 * pad, body, title))


if __name__ == "__main__":
    main()
