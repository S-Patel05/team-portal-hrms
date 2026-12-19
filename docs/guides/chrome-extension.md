# Chrome extension

**Purpose:** clock in, set your status and check today's work from the browser toolbar without opening the portal.
**Who uses it:** everyone (installed by each person, or force-installed by a Google Workspace admin).

The extension in `extension/` is a Manifest V3 extension built with WXT and React. It has a popup, a side panel and an options page, and brings the clock, status, today's action items, the end-of-day report, leave, approvals and notifications to the toolbar. It has **no host permissions and no content scripts**: it cannot read the pages you browse. It connects with a one-click PKCE flow, and its tokens reach only `/api/ext/v1`.

![Chrome extension side panel with clock-in, status and today's action items](../screenshots/chrome-extension.png)

## Build

```bash
pnpm ext:dev            # development build with hot reload
pnpm ext:build:dev      # development build without the dev server
WXT_PORTAL_URL=https://portal.example.com pnpm ext:build   # production build + zip for the Chrome Web Store
pnpm ext:test && pnpm ext:typecheck
```

A production build refuses to start without `WXT_PORTAL_URL` (your portal's `https://` address).

## Load it unpacked (development)

1. Run `pnpm ext:build:dev` (or `pnpm ext:dev`).
2. Open `chrome://extensions`, turn on **Developer mode** and choose **Load unpacked**.
3. Select `extension/.output/chrome-mv3-dev`.
4. Development builds have a fixed public id. Add it to `EXTENSION_IDS` in your development env and restart the portal.

## Allow it on the portal

The portal accepts only extension ids listed in `EXTENSION_IDS` (comma- or space-separated; empty means no extension can connect). In production, list your Web Store id. A production portal refuses the development id unless `EXT_ALLOW_DEV_ID=1`, which is for staging only.

## Configure the portal URL and sign in

1. Open the extension's **Options** and set the **Portal address** (development builds may also use a local development address). Options also let you choose whether the toolbar button opens the quick view or the side panel, the theme and desktop notifications.
2. Click **Connect to the portal**. The portal opens `/connect/extension` in a new tab, where you approve the connection while signed in. Finish in that tab.
3. Connected browsers are listed under **Connected devices** (`/settings/devices`), where you can disconnect them.

**Managed deployment:** a Google Workspace admin can force-install and pin the extension, and set the portal address through Chrome policy (managed storage key `portalUrl`). A pinned address overrides the person's choice.
