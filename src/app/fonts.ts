import localFont from "next/font/local";

/**
 * Self-hosted brand fonts (SIL OFL), Latin subsets built by `scripts/fonts-subset.py` from the full
 * variable files in public/fonts (DIRECTION-V3 §5, §13):
 * - Geist: everything you read and operate. Preloaded, swap, with a metric-matched Arial fallback so
 *   the swap does not shift the layout.
 * - Bricolage Grotesque: the voice face only (greeting, hero sentence, empty and success headlines,
 *   sign-in, wordmark) through the `font-voice` class. Not preloaded: pages without a voice line never
 *   download it. Normal width only; weights 500-700.
 */
export const geist = localFont({
  src: "../../public/fonts/Geist-Latin.woff",
  variable: "--font-geist",
  weight: "100 900",
  display: "swap",
  adjustFontFallback: "Arial",
});

export const bricolage = localFont({
  src: "../../public/fonts/BricolageGrotesque-Latin.woff",
  variable: "--font-bricolage",
  weight: "500 700",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
});
