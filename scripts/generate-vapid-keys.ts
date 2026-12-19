/**
 * `pnpm push:keys` — generate a VAPID key pair for Web Push (NOTIF-03) and print the env lines.
 * Nothing is written to disk: paste the output into the server's environment (for local
 * development, your .env.local). Keep VAPID_PRIVATE_KEY secret; rotating the pair makes every
 * browser re-subscribe (each person switches push on again in Settings → Notifications).
 * Usage: `pnpm push:keys mailto:you@your-company.example` (the subject push services can contact).
 */
import webpush from "web-push";

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
const subject = process.argv[2] ?? "mailto:ops@example.com";

console.log(`# Web Push (VAPID) keys generated ${new Date().toISOString()}`);
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log(`VAPID_SUBJECT=${subject}`);
