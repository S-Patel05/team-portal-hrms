/**
 * "Review before launch" marker for the default leave policies `pnpm db:setup:production`
 * creates. The policies are a sensible starting point, not your agreed policy: the
 * marker sits at the start of the policy note, Settings › Leave policies shows a badge for it,
 * and saving a new version from the edit dialog drops it (the admin has reviewed the type).
 * Pure: imported by server code and the client policy dialog.
 */
export const REVIEW_BEFORE_LAUNCH = "Review before launch";

export const REVIEW_BEFORE_LAUNCH_NOTE = `${REVIEW_BEFORE_LAUNCH}: company default, edit to match your agreed policy. Not legal advice.`;

export function needsLaunchReview(note: string | null | undefined): boolean {
  return Boolean(note && note.startsWith(REVIEW_BEFORE_LAUNCH));
}
