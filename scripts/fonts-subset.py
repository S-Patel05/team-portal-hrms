"""Latin subsets of the brand fonts (DIRECTION-V3 §13: fonts subset to Latin for Pakistan mobile networks).

Reads the full variable fonts in public/fonts (SIL OFL, kept as the source) and writes WOFF subsets
next to them, keeping every variation axis:

  public/fonts/Geist-Latin.woff                  UI text (every page, preloaded)
  public/fonts/BricolageGrotesque-Latin.woff     the voice face (greeting, hero sentence, sign-in), not preloaded

Run: python3 scripts/fonts-subset.py   (needs fontTools; WOFF2 would also need brotli)
"""
from __future__ import annotations

import pathlib

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = pathlib.Path(__file__).resolve().parents[1]
FONTS = ROOT / "public" / "fonts"

# Basic Latin, Latin-1 and Latin Extended-A (names such as "Zoë" or "Łukasz"), general punctuation,
# currency, arrows, maths and the UI symbols the app draws as text (⌘ ⇧ ⌥ ↵ ✓ · •).
UNICODES = (
    list(range(0x20, 0x7F))
    + list(range(0xA0, 0x180))
    + list(range(0x2010, 0x2030))
    + [0x2039, 0x203A, 0x2044, 0x20A8, 0x20AC, 0x2116, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193,
       0x2212, 0x2215, 0x2248, 0x2260, 0x2264, 0x2265, 0x00D7, 0x00F7, 0x2318, 0x21E7,
       0x2325, 0x2303, 0x23CE, 0x21B5, 0x2713, 0x2715, 0x25CF, 0x2022, 0x00B7]
)

FEATURES = ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "tnum", "pnum", "lnum", "case", "ss01", "zero"]


def subset_font(src: str, out: str, pin: dict | None = None) -> None:
    font = TTFont(FONTS / src)
    opts = subset.Options()
    opts.layout_features = FEATURES
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    opts.glyph_names = False
    sub = subset.Subsetter(options=opts)
    sub.populate(unicodes=UNICODES)
    sub.subset(font)
    if pin:
        # Bricolage is only ever used at normal width (DIRECTION-V3 §5: font-stretch 100%) and at
        # weights 500-700: pin the width axis and narrow the weight range to keep the file small.
        # (Instancing after subsetting: the full font trips fontTools on an unused glyph.)
        font = instancer.instantiateVariableFont(font, pin)
    font.flavor = "woff"
    font.save(FONTS / out)
    before = (FONTS / src).stat().st_size
    after = (FONTS / out).stat().st_size
    print(f"{out}: {before // 1024} KB -> {after // 1024} KB")


if __name__ == "__main__":
    subset_font("Geist-Variable.ttf", "Geist-Latin.woff")
    subset_font("BricolageGrotesque-Variable.ttf", "BricolageGrotesque-Latin.woff", pin={"wdth": 100, "wght": (500, 700)})
