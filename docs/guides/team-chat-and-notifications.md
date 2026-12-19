# Team chat and notifications

**Purpose:** talk to your team and never miss a request that needs you.
**Who uses it:** everyone.

## Chat

**Chat** (`/chat`, shortcut `G C`) has direct messages and project conversations. Start a direct message with `C M`.

- `Enter` sends, `Shift+Enter` adds a new line.
- Type `@` to mention a colleague; they are notified.
- React to messages to acknowledge them without a reply.

![Team chat conversation with mentions and reactions](../screenshots/team-chat.png)

## Inbox and notifications

The **Inbox** (`/inbox`, shortcut `G I`) collects what needs you and what changed: requests to decide (leave, corrections, payroll, reviews), mentions and updates. **Approvals** (`/approvals`) and **Notifications** (`/notifications`) are focused views of the same stream. Updates arrive in realtime; mark everything read from the ⌘K palette.

![Inbox of approvals, mentions and updates that need attention](../screenshots/notifications-inbox.png)

### Desktop notifications

While the portal is open, the browser can show desktop notifications. Allow them when the browser asks.

### Web Push (optional)

Web Push delivers notifications to a device even when the portal tab is closed. It is off until the server has VAPID keys:

1. Generate a key pair:

   ```bash
   pnpm push:keys
   ```

2. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address or an `https://` URL) for **both** the web app and the worker, then restart them.
3. Each person turns on push for their device. Devices are listed, and can be removed one by one, under **Connected devices** (`/settings/devices`). Admins see all devices at `/admin/devices`.

If a key is malformed, the app says so ("Web Push is off: ...") instead of failing silently.

## Email

Some notifications are also sent by email (for example published slips and reminders). See [Email](email.md).

## Tips

- Realtime uses Postgres `LISTEN/NOTIFY`. Behind a transaction pooler, pages fall back to polling about every 20 seconds.
- Set your status to Focus (`S F`) when you want notifications to wait.
