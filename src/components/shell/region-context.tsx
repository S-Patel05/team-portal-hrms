"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_REGION, type Region } from "@/platform/region";

const RegionContext = createContext<Region>(DEFAULT_REGION);

/** The organisation's zones and currencies for client components (mounted once in the app shell). */
export function RegionProvider({ region, children }: { region: Region; children: ReactNode }) {
  return <RegionContext.Provider value={region}>{children}</RegionContext.Provider>;
}

/** Zones and currencies of the organisation; the defaults outside the app shell. */
export function useRegion(): Region {
  return useContext(RegionContext);
}
