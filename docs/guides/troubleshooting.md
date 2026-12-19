# Troubleshooting

**Purpose:** fix the most common problems quickly.
**Who uses it:** developers and operators.

## The app will not start

- **A message names a missing or invalid variable.** Environment variables are validated at start-up in `src/platform/env.ts`. Set the named variable (see the [configuration reference](../configuration.md)) and restart.
- **"DEMO_ORIGIN shares a hostname with APP_URL".** Use a different hostname for demos, for example `demos.localhost` in development or `demos.example.com` in production.
- **Production refuses to start because of the pricing role.** Set `PRICING_DATABASE_URL`, and make sure `DATABASE_URL` uses the app role created by `pnpm db:roles`, which has no rights on schema `pricing`.

## Nothing happens in the background

Engine runs stay queued, PDFs are not rendered, emails are not sent, reminders do not arrive: the **worker** is not running. Start it with `pnpm worker` (or check the `worker` container). The worker also needs `VAULT_PRIVATE_KEYS` and a valid `CHROME_PATH`.

## I changed `.env.local` and nothing changed

Both the web app and the worker read env files only at start. Restart both.

## Sign-in problems

- **`redirect_uri_mismatch`**: the redirect URI in Google Cloud must be exactly `${BETTER_AUTH_URL}/api/auth/callback/google`.
- **"Ask your admin" page**: the person does not exist in People, is inactive, signed in with an account outside `GOOGLE_WORKSPACE_DOMAIN`, or used a personal address no Super Admin allowed. Check the record; every decision is logged in `sign_in_attempts`.
- **Sign-ins expire after a week**: the OAuth consent screen is still in Testing mode. Publish it to Production.
- **Dev login does not show people**: set `DEV_LOGIN=1`, make sure `NODE_ENV` is not `production`, and run `pnpm db:seed`.

## Email is not sent

- In development, `EMAIL_DRIVER=auto` only logs. Set the driver explicitly and add your address to `EMAIL_DEV_ALLOWLIST`.
- Run `pnpm email:verify` to test the connection.
- For Gmail, use an app password, not the account password. See [Email](email.md).

## PDFs fail

Set `CHROME_PATH` to a Chrome or Chromium executable the worker can run (`/usr/bin/chromium` in the Docker image).

## AI features return simulated text

`AI_PROVIDER` is still `fake`. Add keys in **Admin → AI and vault**, set `AI_PROVIDER` (for example `anthropic`) and restart both processes. If calls fail, use the chain test and check monthly caps. See [AI providers](ai-providers.md).

## Notifications are slow

Realtime needs a direct Postgres connection for `LISTEN/NOTIFY`. Through a transaction pooler, pages fall back to polling every ~20 seconds. Behind a proxy, make sure Server-Sent Events are not buffered.

## Web Push is off

The settings page says why, for example a malformed `VAPID_PUBLIC_KEY`. Regenerate with `pnpm push:keys`, set all three `VAPID_*` variables for the web app and the worker, and restart.

## The extension cannot connect

Its id must be listed in `EXTENSION_IDS`. A production portal refuses the development id unless `EXT_ALLOW_DEV_ID=1` (staging only). See [Chrome extension](chrome-extension.md).

## Tests refuse to run

Database tests never use `localhost:5432`. Run Postgres on another port (5433 by default) and set `TEST_DATABASE_URL` or `DATABASE_URL` to it.

Still stuck? Open an issue with the steps to reproduce (never paste secrets or env files).
