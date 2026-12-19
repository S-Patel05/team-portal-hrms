import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";
import { DEV_MANIFEST_KEY, WXT_DEV_SERVER_PORT, appName, hasConfiguredPortal, productionPortal } from "./build/flavor";
import { syncTokens } from "./build/tokens";

const root = import.meta.dirname;

// The portal's design tokens, refreshed on every dev start, build and `wxt prepare`.
syncTokens(root);

/**
 * The Chrome extension (EXT-01..11). Manifest V3, six permissions, no host permissions, no content
 * scripts (NOTES §7). `--mode production` (the default for `wxt build`/`wxt zip`) is the Web Store
 * package; any other mode is a development build that may also talk to http://localhost:<port> and
 * carries the dev `key`, so its id is stable (build/flavor.ts).
 */
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  imports: false,
  alias: { "@kw/contract": path.resolve(root, "../src/contracts/ext.ts") },
  dev: { server: { port: WXT_DEV_SERVER_PORT, strictPort: true }, reloadCommand: false },
  webExt: { disabled: true },
  zip: { artifactTemplate: "portal-chrome-{{version}}{{modeSuffix}}.zip", zipSources: false },
  vite: (env) => ({
    plugins: [tailwindcss()],
    resolve: { dedupe: ["react", "react-dom", "zod"] },
    define: {
      __KW_PRODUCTION_PORTAL__: JSON.stringify(productionPortal()),
      __KW_APP_NAME__: JSON.stringify(appName()),
      __KW_DEV_BUILD__: JSON.stringify(env.mode !== "production"),
    },
  }),
  manifest: ({ mode, command }) => {
    const dev = mode !== "production";
    // Only a real package build (`wxt build` / `wxt zip`), not `wxt prepare`, which also resolves the manifest.
    const packaging = process.argv.some((arg) => arg === "build" || arg === "zip");
    if (!dev && command === "build" && packaging && !hasConfiguredPortal()) {
      throw new Error("Set WXT_PORTAL_URL to your portal's https:// address before building the production extension (e.g. WXT_PORTAL_URL=https://portal.example.com pnpm ext:build).");
    }
    const portal = productionPortal();
    const name = appName();
    const connect = [portal, ...(dev ? ["http://localhost:*", "ws://localhost:*"] : [])].join(" ");
    return {
      name,
      description: `Use ${name} from the browser: time clock, status, action items, leave, approvals and notifications.`,
      minimum_chrome_version: "116",
      ...(dev ? { key: DEV_MANIFEST_KEY } : {}),
      permissions: ["sidePanel", "storage", "alarms", "notifications", "contextMenus", "activeTab"],
      icons: { 16: "/icon/16.png", 32: "/icon/32.png", 48: "/icon/48.png", 128: "/icon/128.png" },
      action: {
        default_title: name,
        default_icon: { 16: "/icon/state-off-16.png", 32: "/icon/state-off-32.png" },
      },
      // Only the portal's own pages may hand this extension a Connect code (NOTES §6.2).
      externally_connectable: { matches: [`${portal}/*`, ...(dev ? ["http://localhost/*"] : [])] },
      omnibox: { keyword: "tp" },
      commands: {
        "open-panel": { suggested_key: { default: "Alt+Shift+K" }, description: `Open ${name} beside your work` },
        clock: { suggested_key: { default: "Alt+Shift+C" }, description: "Clock in or out" },
        "capture-page": { suggested_key: { default: "Alt+Shift+S" }, description: "Save this page as an action item" },
        _execute_action: { description: "Open the quick view" },
      },
      storage: { managed_schema: "managed-schema.json" },
      // WXT adds its dev server to script-src while `wxt` (serve) runs; only narrow connect-src for real builds.
      ...(command === "build"
        ? { content_security_policy: { extension_pages: `script-src 'self'; object-src 'self'; connect-src 'self' ${connect};` } }
        : {}),
    };
  },
});
