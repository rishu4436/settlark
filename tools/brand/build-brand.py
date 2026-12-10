#!/usr/bin/env python3
"""Generate the SETTLARK arrow-S brand SVGs (bare mark, app icons, lockups, OG card).

Source mark: "Settlement Flow" S (two angular mint bands). Both open ends now carry an arrowhead:
top-right points right (send), bottom-left points left (receive).
Wordmark is converted to outlines from Sora (OFL) so the SVGs do not depend on installed fonts.
Usage: python3 tools/brand/build-brand.py <out_dir>   (needs fonttools; Sora variable font path via SORA_TTF)
"""
import os, sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

MINT, OBSIDIAN, FOREST, PLATINUM, GREYGREEN, PALE = "#54E8AE", "#091712", "#132820", "#F2FFF9", "#8CA99D", "#B7FFE0"

# Geometry on a 120 box. Union of band + arrowhead, so the static mark is one clean shape per band.
TOP = "M88 19 L106 33 L88 47 V40 H67 L42 65 L26 49 L49 26 H88 Z"
BOTTOM = "M32 101 L14 87 L32 73 V80 H53 L78 55 L94 71 L71 94 H32 Z"
LINK = "M42 65 L53 54 L78 55 L67 66 Z"
# Same silhouette split into band + head (used by the animated component)
TOP_BAND = "M88 26 H49 L26 49 L42 65 L67 40 H88 Z"
TOP_HEAD = "M88 19 L106 33 L88 47 Z"
BOT_BAND = "M32 94 H71 L94 71 L78 55 L53 80 H32 Z"
BOT_HEAD = "M32 101 L14 87 L32 73 Z"

def mark(fill=MINT, link=True, extra=""):
    s = f'<path d="{TOP}" fill="{fill}"/><path d="{BOTTOM}" fill="{fill}"/>'
    if link:
        s += f'<path d="{LINK}" fill="{PALE}"/>'
    return s

def svg(w, h, vb, body, title="SETTLARK"):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{vb}" role="img" aria-label="{title}">'
            f'<title>{title}</title>{body}</svg>\n')

def tile(bg, fg, scale=0.78, link=False, rx=25):
    t = f'translate(60 60) scale({scale}) translate(-60 -60)'
    return svg(1200, 1200, "0 0 120 120",
               f'<rect width="120" height="120" rx="{rx}" fill="{bg}"/><g transform="{t}">'
               f'<path d="{TOP}" fill="{fg}"/><path d="{BOTTOM}" fill="{fg}"/></g>')

def outline(font, text, size, tracking, x0, y0):
    gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font["head"].unitsPerEm
    k = size / upm; x = x0; out = []
    for ch in text:
        if ch == " ":
            x += font["hmtx"][cmap[32]][0] * k + tracking; continue
        gn = cmap[ord(ch)]; pen = SVGPathPen(gs)
        gs[gn].draw(TransformPen(pen, (k, 0, 0, -k, x, y0)))
        out.append(pen.getCommands()); x += font["hmtx"][gn][0] * k + tracking
    return " ".join(out), x

def lockup(font_bold, font_reg, word, tag, raw=False):
    wp, wend = outline(font_bold, "SETTLARK", 34, 3.2, 92, 68)
    tp, tend = outline(font_reg, "MONEY WITHOUT BOUNDARIES", 8.6, 2.6, 93.5, 90)
    w = max(wend, tend) + 6
    m = f'<g transform="translate(2 20) scale(.7)">{mark(MINT, True)}</g>'
    body = m + f'<path d="{wp}" fill="{word}"/><path d="{tp}" fill="{tag}"/>'
    if raw:
        return body, w
    return svg(round(w * 4), 480, f"0 0 {w:.0f} 120", body)

def og_card(bold, reg):
    body, w = lockup(bold, reg, PLATINUM, GREYGREEN, raw=True)
    k = 3.0  # lockup scale on the 1200x630 card
    x = (1200 - w * k) / 2
    return svg(1200, 630, "0 0 1200 630",
               f'<rect width="1200" height="630" fill="{OBSIDIAN}"/>'
               f'<rect x="0" y="560" width="1200" height="70" fill="{FOREST}"/>'
               f'<g transform="translate({x:.1f} 168) scale({k})">{body}</g>'
               f'<path d="M60 595 H1140" stroke="{MINT}" stroke-opacity=".35" stroke-width="2" stroke-dasharray="2 10" stroke-linecap="round"/>',
               "SETTLARK. Money without boundaries.")

def main(out):
    os.makedirs(out, exist_ok=True)
    ttf = os.environ.get("SORA_TTF", "/usr/share/fonts/truetype/sand-box/google/Sora/Sora-VariableFont_wght.ttf")
    bold = instancer.instantiateVariableFont(TTFont(ttf), {"wght": 700})
    reg = instancer.instantiateVariableFont(TTFont(ttf), {"wght": 500})
    files = {
        "settlark-mark.svg": svg(1200, 1200, "0 0 120 120", mark()),
        "settlark-mark-mono.svg": svg(1200, 1200, "0 0 120 120", mark(OBSIDIAN, False)),
        "settlark-icon-dark.svg": tile(FOREST, MINT),
        "settlark-icon-accent.svg": tile(MINT, OBSIDIAN),
        "settlark-icon-light.svg": tile(PLATINUM, OBSIDIAN),
        "settlark-favicon.svg": tile(OBSIDIAN, MINT, scale=0.86, rx=26),
        "settlark-lockup.svg": lockup(bold, reg, PLATINUM, GREYGREEN),
        "settlark-lockup-light.svg": lockup(bold, reg, OBSIDIAN, "#4E6A5E"),
        "settlark-og.svg": og_card(bold, reg),
    }
    for n, s in files.items():
        open(os.path.join(out, n), "w").write(s)
    print("wrote", len(files), "svgs to", out)

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "brand-out")
