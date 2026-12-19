# Email

**Purpose:** send notifications, reminders and published slips by email.
**Who uses it:** the installer; Admins test it in Settings.

## Choose a driver

`EMAIL_DRIVER` is `auto` (default), `smtp`, `resend` or `log`. With `auto` the app uses SMTP when a user and password are set, otherwise Resend when `RESEND_API_KEY` is set, otherwise it only logs. **Outside production, `auto` always logs**, so a developer's real credentials never mail seeded people.

## Option 1: Gmail or Google Workspace with an app password

1. Turn on 2-Step Verification for the sending mailbox and create an **app password** in the Google account's security settings.
2. Set:

   ```bash
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=notifications@example.com
   SMTP_PASS=abcd efgh ijkl mnop        # spaces are removed automatically
   EMAIL_FROM="Team Portal <notifications@example.com>"
   ```

   `GMAIL_USER` and `GOOGLE_APP_PASS` are accepted as aliases. Do not use a variable named `USER`: your shell already sets it.

## Option 2: any SMTP server

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASS`. Port 465 uses TLS; port 587 uses STARTTLS (set `SMTP_SECURE` only if your server needs a non-default choice).

## Option 3: Resend

Set `RESEND_API_KEY` and `EMAIL_FROM` on a domain you verified with Resend (SPF, DKIM and DMARC records).

## Other settings

- `EMAIL_FROM_NAME`: display name when `EMAIL_FROM` has none (defaults to `APP_NAME`).
- `EMAIL_REPLY_TO`: optional reply-to address.

## Test it

```bash
pnpm email:verify    # checks the connection without sending anything
```

In the app, **Settings → Company → Email** verifies the connection and sends a test to yourself. The Launch hub has an **Email sending** step.

## Development allowlist guard

In development nothing is mailed unless you opt in: set `EMAIL_DRIVER` explicitly (for example `smtp`) **and** list each address that may receive real mail in `EMAIL_DEV_ALLOWLIST`. Exact addresses are preferred; `@domain` entries are allowed, except the seed domain and `GOOGLE_WORKSPACE_DOMAIN`, which are ignored as domain entries.

All sends go through the worker, which retries failures. Restart the worker after changing email settings.
