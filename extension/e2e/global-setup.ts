import { execFileSync } from "node:child_process";
import path from "node:path";
import { BASE_URL } from "./fixtures";

/** Build the development flavour (stable id from the dev key) and check the portal is up. */
export default async function globalSetup() {
  const root = path.resolve(import.meta.dirname, "..");
  if (!process.env.KW_E2E_SKIP_BUILD) {
    execFileSync("pnpm", ["exec", "wxt", "build", "--mode", "development"], { cwd: root, stdio: "inherit" });
  }
  let ok = false;
  try {
    const res = await fetch(`${BASE_URL}/sign-in`, { redirect: "manual" });
    ok = res.status < 500;
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new Error(
      `The portal is not answering at ${BASE_URL}. Start it with DEV_LOGIN=1 and EXTENSION_IDS=<dev id> on its own database (see playwright.config.ts).`,
    );
  }
}
