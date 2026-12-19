"use client";

import { useMySpaceLive } from "./shared";

/** Mount once on /me: refreshes the page when My space changes elsewhere (another tab, the extension, a reminder). */
export function MySpaceLive({ employeeId }: { employeeId: string }) {
  useMySpaceLive(employeeId);
  return null;
}
