# Google sign-in

**Purpose:** let your people sign in with their Google accounts.
**Who uses it:** the installer and Super Admins.

Team Portal signs people in with **Google only**. There is no open sign-up: a person must exist in People before they can sign in.

## Create the OAuth client

1. In Google Cloud Console, open **APIs & Services → OAuth consent screen**. Choose **External** (so allowed personal addresses can sign in), with the scopes `openid`, `email` and `profile`. Publish it to **Production**: Testing mode expires sign-ins.
2. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**.
3. Add the authorised redirect URIs. The pattern is always `${BETTER_AUTH_URL}/api/auth/callback/google`:
   - development: `http://localhost:3000/api/auth/callback/google`
   - production: `https://<your-domain>/api/auth/callback/google`
4. Put the client id and secret in the environment:

   ```bash
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_WORKSPACE_DOMAIN=example.com          # your Google Workspace domain
   BETTER_AUTH_URL=https://portal.example.com   # the exact origin people use, same as APP_URL
   ```

5. Restart the web app.

## Who can sign in

These rules are enforced and unit-tested in `src/platform/auth/gate.ts`:

- **Workspace accounts** need a verified `hd` claim equal to `GOOGLE_WORKSPACE_DOMAIN`, a verified email, and an active employee with that work email.
- **Personal Google accounts** (for example a contractor's Gmail address) get in only if a Super Admin allowed that exact address for that person. It is bound to that Google account on first sign-in. This is the allowlist of extra emails.
- No implicit account linking and no session cookie cache. Deactivating someone deletes their sessions at once, and every request re-checks their status.
- Every decision is recorded in `sign_in_attempts`. Refused people land on a page that tells them to ask their admin (`/sign-in/denied`).

## Tips

- The Launch hub has a **Google sign-in check** step that confirms the setup.
- A `redirect_uri_mismatch` error means the URI in Google Cloud does not exactly match `BETTER_AUTH_URL` plus `/api/auth/callback/google` (scheme, host, port, no trailing slash).
- For local development you can skip Google entirely with `DEV_LOGIN=1`.
