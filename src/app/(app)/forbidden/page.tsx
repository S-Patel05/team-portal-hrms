import { forbidden } from "next/navigation";

export const metadata = { title: "No access" };

/**
 * Legacy `/forbidden` address (older links and bookmarks). Access denials now answer 403 on
 * the page that was refused (`forbidden()` → `(app)/forbidden.tsx`); this keeps the old URL
 * meaningful with the same screen and status.
 */
export default function ForbiddenPage() {
  forbidden();
}
