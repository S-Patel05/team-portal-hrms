import type { CSSProperties, ElementType, ReactNode } from "react";
import { Children, isValidElement, cloneElement } from "react";
import { cn } from "@/lib/utils";
import { DURATION } from "./tokens";

/**
 * The page's one settle (§9): objects land on the floor, 420ms, 45ms apart in reading order,
 * capped at eight. CSS does the work (`.kw-settle`), so this renders on the server and needs no
 * JavaScript; `prefers-reduced-motion` turns it into a 200ms fade in globals.css.
 *
 *   <Settle index={0} as="section">…</Settle>
 *   <Settle sheet>…</Settle>   // 560ms for paper
 */
export function Settle({
  index = 0,
  sheet,
  as: Tag = "div",
  className,
  style,
  children,
  ...rest
}: {
  index?: number;
  sheet?: boolean;
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  [key: string]: unknown;
}) {
  const i = Math.min(index, DURATION.staggerCap - 1);
  return (
    <Tag className={cn("kw-settle", sheet && "kw-settle--sheet", className)} style={{ "--i": i, ...style } as CSSProperties} {...rest}>
      {children}
    </Tag>
  );
}

/** Numbers each direct child in reading order so they share one stagger. */
export function SettleGroup({ children, start = 0 }: { children: ReactNode; start?: number }) {
  let i = start;
  return (
    <>
      {Children.map(children, (child) => {
        if (!isValidElement<{ style?: CSSProperties; className?: string }>(child)) return child;
        const idx = Math.min(i++, DURATION.staggerCap - 1);
        return cloneElement(child, {
          className: cn("kw-settle", child.props.className),
          style: { "--i": idx, ...child.props.style } as CSSProperties,
        });
      })}
    </>
  );
}
