"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { useState, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

/** `nonce` is this request's CSP nonce (src/proxy.ts); next-themes needs it for its inline theme script. */
export function AppProviders({ children, nonce }: { children: ReactNode; nonce?: string }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 15_000, refetchOnWindowFocus: true, retry: 1 },
        },
      }),
  );
  return (
    // v2 (DIRECTION-V2 §2.1): light by default. A new storage key starts everyone on light once; a
    // choice made from the theme menu after that is saved and respected.
    // `scriptProps`: the no-flash script only matters in the server HTML. When a boundary (404, error)
    // re-renders the provider on the client, React 19 warns about a <script> it will never run;
    // marking the client copy as inert data keeps the console clean without changing behaviour.
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      storageKey="kw-theme-v2"
      enableSystem
      disableTransitionOnChange
      nonce={nonce}
      scriptProps={typeof window === "undefined" ? undefined : { type: "application/json" }}
    >
      <QueryClientProvider client={queryClient}>
        <NuqsAdapter>
          <TooltipProvider delayDuration={300}>
            {children}
            {/* Position is the wrapper's call: top-centre on phones so a toast never sits on an open bottom sheet or the bottom bar. */}
            <Toaster />
          </TooltipProvider>
        </NuqsAdapter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
