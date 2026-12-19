"use client";

import { useEffect, useRef, useState } from "react";

const A4_W = 794; // 210mm at 96dpi
const A4_H = 1123; // 297mm

/**
 * The A4 slip document scaled to the available width (sandboxed iframe, no scripts), lying on the
 * floor as a level-3 paper sheet so it reads as one of the portal's documents (§5.6).
 */
export function SlipPreview({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1, entry.contentRect.width / A4_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="sheet w-full overflow-hidden p-0" style={{ height: A4_H * scale }} aria-label="Salary slip preview">
      <iframe title="Salary slip preview" srcDoc={html} sandbox="" style={{ width: A4_W, height: A4_H, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0, display: "block" }} />
    </div>
  );
}
