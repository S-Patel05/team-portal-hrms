/**
 * Next.js start-up hook (runs once per server process, never during `next build`).
 * Production web servers refuse to start when the database role split is missing
 * (PROP-04; see `src/platform/db/startup.ts`).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { exitUnlessDatabaseRolesSafe } = await import("@/platform/db/startup");
  await exitUnlessDatabaseRolesSafe();
}
