import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { CircleX, EyeOff, Puzzle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EXT_DEV_EXTENSION_ID, extConnectQuery } from "@/contracts/ext";
import { getActor } from "@/platform/authz";
import { isAllowedExtensionId, resolveDeviceLabel } from "@/modules/devices/config";
import { parseScopes } from "@/modules/devices/scopes";
import { connectNeedsFreshSignIn, describeScopes } from "@/modules/devices/service";
import { ConnectCard, NotifyExtensionProblem, ReauthCard } from "@/modules/devices/components/connect-card";

export const metadata = { title: "Connect the Chrome extension" };
export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

function single(sp: Search): Record<string, string> {
  return Object.fromEntries(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
}

/**
 * The one-click Connect page the Chrome extension opens (EXT-01). Needs a normal Google-signed-in
 * portal session; without one, sign-in comes first and brings the person back here with the
 * extension's query intact. Nothing is shared until the person presses Connect.
 */
export default async function ConnectExtensionPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = single(await searchParams);
  const actor = await getActor();
  if (!actor) {
    const qs = new URLSearchParams(sp).toString();
    redirect(`/sign-in?next=${encodeURIComponent(`/connect/extension${qs ? `?${qs}` : ""}`)}`);
  }

  // Problem screens tell the extension that opened this page why, so its panel stops waiting.
  const notifyTo =
    /^[a-p]{32}$/.test(sp.extension_id ?? "") && sp.state && sp.state.length <= 200 ? { extensionId: sp.extension_id!, state: sp.state } : null;
  const parsed = extConnectQuery.safeParse(sp);
  if (!parsed.success) {
    return (
      <Problem
        icon={CircleX}
        title="This connect link isn’t complete"
        body="Open the extension from the browser toolbar and press Connect there. It opens this page with everything it needs."
        notify={notifyTo && { ...notifyTo, reason: "The portal got an incomplete connect link. Press Connect to try again." }}
      />
    );
  }
  const q = parsed.data;
  if (!isAllowedExtensionId(q.extension_id)) {
    return (
      <Problem
        icon={Puzzle}
        title="This extension can’t connect to the portal"
        body="Only the Chrome extension from the Chrome Web Store can connect. If you installed it some other way, remove it and install it again, or ask your admin."
        notify={notifyTo && { ...notifyTo, reason: "The portal does not accept this copy of the extension. Install the Chrome extension from the Chrome Web Store, or ask your admin." }}
      />
    );
  }
  if (actor.readOnly || actor.impersonator) {
    return (
      <Problem
        icon={EyeOff}
        title={`You are viewing as ${actor.name}`}
        body="Connect a browser from your own account. Stop viewing as someone else first, then press Connect in the extension again."
        notify={notifyTo && { ...notifyTo, reason: "The portal is viewing as someone else. Stop viewing as them, then press Connect again." }}
      />
    );
  }

  // A recent sign-in, not just a live session cookie: sign out and in again first.
  if (await connectNeedsFreshSignIn(actor)) {
    const qs = new URLSearchParams(sp).toString();
    return <ReauthCard next={`/connect/extension${qs ? `?${qs}` : ""}`} person={{ name: actor.name, email: actor.email, image: actor.image }} />;
  }

  const deviceLabel = resolveDeviceLabel(q.device, (await headers()).get("user-agent"));
  const scopes = parseScopes(q.scope);
  return (
    <ConnectCard
      developmentBuild={q.extension_id === EXT_DEV_EXTENSION_ID}
      extensionId={q.extension_id}
      challenge={q.challenge}
      state={q.state}
      device={q.device ?? null}
      scope={q.scope ?? null}
      deviceLabel={deviceLabel}
      scopeLines={describeScopes(scopes)}
      person={{ name: actor.name, email: actor.email, image: actor.image }}
    />
  );
}

function Problem({
  icon: Icon,
  title,
  body,
  notify,
}: {
  icon: typeof CircleX;
  title: string;
  body: string;
  notify?: { extensionId: string; state: string; reason: string } | null;
}) {
  return (
    <div className="kw-settle slab p-6 md:p-8" style={{ "--i": 0 } as React.CSSProperties}>
      {notify && <NotifyExtensionProblem {...notify} />}
      <span className="grid size-12 place-items-center rounded-full bg-warn-soft text-warn">
        <Icon className="size-6" aria-hidden />
      </span>
      <h1 className="kw-display mt-4 text-ink">{title}</h1>
      <p className="mt-2 text-body text-ink-muted">{body}</p>
      <div className="mt-6">
        <Button variant="outline" asChild>
          <Link href="/dashboard">Go to the portal</Link>
        </Button>
      </div>
    </div>
  );
}
