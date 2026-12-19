import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppProviders } from "@/components/providers/app-providers";
import { NoFlashScript } from "@/components/providers/no-flash-script";
import { headers } from "next/headers";
import { NONCE_HEADER } from "@/platform/http/csp";
import { UI_PREFS_SCRIPT } from "@/components/shell/ui-prefs";
import { bricolage, geist } from "./fonts";
import "./globals.css";
import { APP_NAME } from "@/config/brand";

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: `${APP_NAME}: the company's internal portal for the workday, people, payroll and the requirements engine.`,
  applicationName: APP_NAME,
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f9f7f5" },
    { media: "(prefers-color-scheme: dark)", color: "#120f0d" },
  ],
};

/**
 * Reading the request headers renders every page per request, which the nonce Content-Security-Policy
 * needs (src/proxy.ts): a prerendered page would carry inline scripts without this request's nonce.
 *
 * The inline script resolves the Appearance switches that are not the theme (High contrast, Large
 * text, Reduce motion, celebrations) before first paint, so no page flashes in the wrong mode
 * (DESIGN-TOKENS §4.1). The theme itself is next-themes' own no-flash script.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning className={`${geist.variable} ${bricolage.variable}`}>
      <head>
        <NoFlashScript nonce={nonce} html={UI_PREFS_SCRIPT} />
      </head>
      <body className="min-h-dvh">
        <AppProviders nonce={nonce}>{children}</AppProviders>
      </body>
    </html>
  );
}
