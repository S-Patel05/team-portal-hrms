"use client";

import { Download } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";

/** The demo page's primary on phones (DIRECTION.md §10): Download demo as the bar's raised node. Renders nothing. */
export function DemoPhoneNode({ href }: { href: string }) {
  useMobileNode({ label: "Download demo", icon: Download, href });
  return null;
}
