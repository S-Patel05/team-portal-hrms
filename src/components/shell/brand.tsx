import type { CSSProperties } from "react";
import { APP_NAME, DEFAULT_LOGO } from "@/config/brand";
import { cn } from "@/lib/utils";

/**
 * Product logo: the default tile mark (swaps for light/dark grounds) and, for the horizontal
 * variant, the configurable product name (APP_NAME) set as text so it follows configuration.
 */
export function AppLogo({ className, variant = "horizontal" }: { className?: string; variant?: "horizontal" | "mark" }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-2", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={DEFAULT_LOGO.markLight} alt={variant === "mark" ? APP_NAME : ""} aria-hidden={variant === "mark" ? undefined : true} className="h-full w-auto dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={DEFAULT_LOGO.markDark} alt="" aria-hidden className="hidden h-full w-auto dark:block" />
      {variant === "horizontal" && <span className="font-brand whitespace-nowrap text-[1.0625rem] leading-none font-semibold tracking-[-0.01em] text-ink">{APP_NAME}</span>}
    </span>
  );
}

/**
 * The four mark pieces (DIRECTION.md §5.15), cut from the mark's 100-unit grid at a 52-unit
 * crop: stem = keep · node = connect · upper arm = automate · lower arm = build, plus the
 * admin tick. An outline in the subtle ink at rest, filled brand orange when active.
 */
export type MarkPieceName = "stem" | "node" | "upper" | "lower" | "tick";

const PIECES: Record<MarkPieceName, React.ReactNode> = {
  stem: <rect x="38" y="26" width="24" height="48" />,
  node: <rect x="38" y="38" width="24" height="24" />,
  upper: <polygon points="30,36 36,30 70,30 30,70" />,
  lower: <polygon points="30,30 70,70 36,70 30,64" />,
  tick: <polyline points="32,52 44,64 68,36" strokeWidth="2" />,
};

export function MarkPiece({
  piece,
  size = 16,
  active,
  className,
  style,
}: {
  piece: MarkPieceName;
  size?: 10 | 16 | 24;
  active?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      viewBox="24 24 52 52"
      width={size}
      height={size}
      aria-hidden
      focusable="false"
      style={style}
      className={cn(
        "shrink-0 transition-[fill,stroke] duration-(--dur-ui) ease-out [vector-effect:non-scaling-stroke]",
        active ? "fill-current stroke-current text-signal" : "fill-none stroke-current text-ink-subtle",
        piece === "tick" && "fill-none",
        className,
      )}
      strokeWidth={1.5}
      strokeLinejoin="miter"
      strokeLinecap="round"
    >
      <g style={{ vectorEffect: "non-scaling-stroke" }}>{PIECES[piece]}</g>
    </svg>
  );
}

/**
 * The whole mark, drawn large as four outlined pieces (sign-in, denied, forbidden). With
 * `assemble` the pieces settle into place once on load (560ms, 45ms stagger); `apart` keeps
 * them unassembled as the only illustration on denied screens. Static under reduced motion.
 */
export function MarkAssembly({ size = 240, assemble = true, apart = false, tone = "line", className }: { size?: number; assemble?: boolean; apart?: boolean; tone?: "line" | "brand"; className?: string }) {
  const pieces: { d: React.ReactNode; dx: number; dy: number }[] = [
    { d: <rect x="0.75" y="0.75" width="44.5" height="44.5" />, dx: -12, dy: -12 },
    { d: <rect x="54.75" y="0.75" width="44.5" height="44.5" />, dx: 12, dy: -12 },
    { d: <rect x="0.75" y="54.75" width="44.5" height="44.5" />, dx: -12, dy: 12 },
    { d: <rect x="54.75" y="54.75" width="44.5" height="44.5" />, dx: 12, dy: 12 },
  ];
  return (
    <svg viewBox="-20 -20 140 140" width={size} height={size} aria-hidden focusable="false" className={cn("overflow-visible", className)}>
      {pieces.map((p, i) => (
        <g
          key={i}
          className={cn(tone === "brand" ? (i === 3 ? "fill-signal stroke-signal" : "fill-slab stroke-signal") : "fill-none stroke-line-strong", assemble && !apart && "kw-mark-piece")}
          style={
            {
              strokeWidth: tone === "brand" ? 1.5 : 1,
              vectorEffect: "non-scaling-stroke",
              "--dx": `${apart ? p.dx * 1.6 : p.dx}px`,
              "--dy": `${apart ? p.dy * 1.6 : p.dy}px`,
              "--i": i,
              transform: apart ? `translate(var(--dx), var(--dy))` : undefined,
            } as CSSProperties
          }
        >
          {p.d}
        </g>
      ))}
    </svg>
  );
}
