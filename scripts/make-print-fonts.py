#!/usr/bin/env python3
"""
Build the ONE shared static font set used by PDF, DOCX and demo rendering.

Why static instances:
  - Chrome/Skia embeds VARIABLE TrueType fonts in PDFs as Type 3 glyph procedures (no hinting, weak text
    extraction, flagged by PDF/A-style checks). Static instances embed as CID TrueType subsets.
  - Word/LibreOffice ignore variable axes; DOCX "brand" mode needs one uniquely named family per role,
    applied by font name, never via the bold flag (DOC-STYLE D8).
One file per role therefore serves PDF (@font-face descriptors pick it by weight, see
`printFontFaceCss()` in src/modules/render/assets.ts), DOCX embedding (unique family names below) and the
demo kit (Latin WOFF subsets of the same instances, written to demo-fonts.css).

Usage (fontTools >= 4.40):
    python3 scripts/make-print-fonts.py public/fonts src/modules/render/assets/fonts \
        --demo-css src/modules/demos/kit/demo-fonts.css

Inputs: Geist-Variable.ttf (wght 100-900), BricolageGrotesque-Variable.ttf (opsz 12-96, wght 200-800,
wdth 75-100). Both are SIL OFL 1.1 with no Reserved Font Name, so instanced copies may keep the names;
the OFL texts are copied next to the outputs.
"""
import base64
import os
import shutil
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

args = sys.argv[1:]
demo_css = None
if "--demo-css" in args:
    i = args.index("--demo-css")
    demo_css = args[i + 1]
    del args[i : i + 2]
SRC = args[0] if len(args) > 0 else "public/fonts"
OUT = args[1] if len(args) > 1 else "src/modules/render/assets/fonts"
os.makedirs(OUT, exist_ok=True)

# (source, output file, axis location, unique family name). D3: Geist 400/500/600; Bricolage H2 600/wdth 95/opsz 24,
# H1 650/wdth 92/opsz 48 (also the demo display face), cover title 700/wdth 88/opsz 96.
# Keep this table in sync with PRINT_FONTS in src/modules/render/print-fonts.ts.
JOBS = [
    ("Geist-Variable.ttf", "KW-Geist-Regular.ttf", {"wght": 400}, "Geist"),
    ("Geist-Variable.ttf", "KW-Geist-Medium.ttf", {"wght": 500}, "Geist Medium"),
    ("Geist-Variable.ttf", "KW-Geist-SemiBold.ttf", {"wght": 600}, "Geist SemiBold"),
    ("BricolageGrotesque-Variable.ttf", "KW-Bricolage-Heading.ttf", {"wght": 600, "wdth": 95, "opsz": 24}, "Bricolage Grotesque Heading"),
    ("BricolageGrotesque-Variable.ttf", "KW-Bricolage-Display.ttf", {"wght": 650, "wdth": 92, "opsz": 48}, "Bricolage Grotesque Display"),
    ("BricolageGrotesque-Variable.ttf", "KW-Bricolage-Cover.ttf", {"wght": 700, "wdth": 88, "opsz": 96}, "Bricolage Grotesque Cover"),
]

for src, dst, loc, family in JOBS:
    font = instantiateVariableFont(TTFont(os.path.join(SRC, src)), loc, updateFontNames=False)
    for tag in ("STAT", "fvar", "avar", "gvar", "HVAR", "MVAR", "cvar"):
        if tag in font:
            del font[tag]
    name = font["name"]
    name.names = [r for r in name.names if r.nameID not in (1, 2, 3, 4, 6, 16, 17, 21, 22, 25)]
    ps = family.replace(" ", "") + "-Regular"
    for pid, eid, lid in ((3, 1, 0x409), (1, 0, 0)):
        name.setName(family, 1, pid, eid, lid)
        name.setName("Regular", 2, pid, eid, lid)
        name.setName(f"{ps};static print instance", 3, pid, eid, lid)
        name.setName(family, 4, pid, eid, lid)
        name.setName(ps, 6, pid, eid, lid)
    # One "Regular" face per unique family (DOCX applies emphasis by font name, never bold/italic flags).
    font["OS/2"].usWeightClass = 400
    font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0b1100001) | 0b1000000
    font["head"].macStyle = 0
    out = os.path.join(OUT, dst)
    font.save(out)
    print(out, os.path.getsize(out))

for lic in ("OFL-Geist.txt", "OFL-BricolageGrotesque.txt"):
    shutil.copyfile(os.path.join(SRC, lic), os.path.join(OUT, lic))

if demo_css:
    # Latin subsets of the SAME static instances, base64 WOFF (no brotli needed), for the demo kit's
    # <style id="kw-fonts">. Family names are the ones the demo skeleton uses: "KW Display", "KW Text".
    U = "U+0020-007E,U+00A0-00FF,U+2013-2014,U+2018-2019,U+201C-201D,U+2022,U+2026,U+2032-2033,U+20AC,U+2122,U+2190-2193,U+2212,U+00D7"

    def woff_b64(path):
        f = TTFont(path)
        opts = subset.Options()
        opts.flavor = "woff"
        opts.layout_features = ["kern", "liga", "calt", "tnum", "lnum", "case"]
        opts.name_IDs = ["*"]
        opts.notdef_outline = False
        opts.hinting = False
        opts.desubroutinize = True
        s = subset.Subsetter(opts)
        s.populate(unicodes=subset.parse_unicodes(U))
        s.subset(f)
        tmp = path + ".woff.tmp"
        subset.save_font(f, tmp, opts)
        data = open(tmp, "rb").read()
        os.remove(tmp)
        return base64.b64encode(data).decode()

    faces = [
        ("KW Display", 650, "KW-Bricolage-Display.ttf"),
        ("KW Text", 400, "KW-Geist-Regular.ttf"),
        ("KW Text", 500, "KW-Geist-Medium.ttf"),
        ("KW Text", 600, "KW-Geist-SemiBold.ttf"),
    ]
    css = (
        "/* Demo fonts: SIL OFL 1.1 (Bricolage Grotesque, Geist). Latin subsets of the shared static print set\n"
        "   (src/modules/render/assets/fonts, built by scripts/make-print-fonts.py), WOFF, inlined. Injected into\n"
        "   <style id=\"kw-fonts\"> by the demo assembler. Weights above 600 resolve to the 600 face. */\n"
    )
    for fam, weight, file in faces:
        css += '@font-face{font-family:"%s";src:url(data:font/woff;base64,%s) format("woff");font-weight:%d;font-style:normal;font-display:block}\n' % (
            fam,
            woff_b64(os.path.join(OUT, file)),
            weight,
        )
    open(demo_css, "w").write(css)
    print(demo_css, len(css))
