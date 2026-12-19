import { useEffect, useId, useState, type ReactNode } from "react";
import { browser } from "wxt/browser";
import { ArrowUpRight, Keyboard, Link2, TriangleAlert, Unplug } from "lucide-react";
import { disconnect, startConnect } from "@/lib/auth";
import { readManagedOrigin } from "@/lib/environment";
import { IS_DEV_BUILD, PRODUCTION_PORTAL } from "@/lib/env";
import { messageOf } from "@/lib/errors";
import { formatInstantDay } from "@/lib/format";
import { requestSync, requestToolbarRefresh } from "@/lib/messages";
import { isValidPort, portalHost, portalOrigin } from "@/lib/portal";
import { connectionItem, meItem, notifyStateItem, settingsItem, updateSettings, type Settings, type ThemeSetting, type ToolbarOpens } from "@/lib/storage";
import { AppMark } from "../brand";
import { APP_NAME } from "@/lib/env";
import { useStorageItem } from "../hooks";
import { useTheme } from "../theme";
import { Button } from "../ui/button";
import { ErrorLine, Group, Pill } from "../ui/display";
import { Input, Segmented, Switch } from "../ui/field";

const COMMAND_LABELS: Record<string, string> = {
  "open-panel": `Open ${APP_NAME} beside your work`,
  clock: "Clock in or out",
  "capture-page": "Save this page as a task",
  _execute_action: "Open the quick view",
};
const COMMAND_ORDER = Object.keys(COMMAND_LABELS);
/** Shortcuts with no default: "not set" is normal for them, not a problem. */
const OPTIONAL_COMMANDS = new Set(["_execute_action"]);

interface Shortcut {
  name: string;
  label: string;
  shortcut: string;
}

/** Chrome extension settings (EXT-11): connection, portal, appearance, toolbar, notifications, shortcuts. */
export function OptionsApp() {
  const settings = useStorageItem(settingsItem);
  const conn = useStorageItem(connectionItem);
  const me = useStorageItem(meItem);
  const s: Settings = settings.value;
  useTheme(s.theme ?? "portal", me.value?.theme);

  const [managed, setManaged] = useState<string | null>(null);
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  const [busy, setBusy] = useState<"connect" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void readManagedOrigin().then(setManaged);
    void browser.commands.getAll().then((all) =>
      setShortcuts(
        all
          .filter((c) => c.name && COMMAND_LABELS[c.name])
          .map((c) => ({ name: c.name!, label: COMMAND_LABELS[c.name!]!, shortcut: c.shortcut ?? "" }))
          .sort((a, b) => COMMAND_ORDER.indexOf(a.name) - COMMAND_ORDER.indexOf(b.name)),
      ),
    );
  }, []);

  const target = managed ?? portalOrigin(s);
  const connected = conn.value;

  const save = async (patch: Partial<Settings>) => {
    const portalChanges = (patch.portal && patch.portal !== s.portal) || (patch.localPort !== undefined && patch.localPort !== s.localPort);
    if (portalChanges && connected) {
      setBusy("disconnect");
      await disconnect();
      setBusy(null);
    }
    await updateSettings(patch);
    if (patch.toolbarOpens) requestToolbarRefresh();
    if (patch.desktopNotifications === true) {
      // Start fresh: notifications that arrived while this was off are not raised in a burst.
      await notifyStateItem.setValue({ since: null, seen: [] });
      requestSync();
    }
  };

  const connect = async () => {
    setBusy("connect");
    setError(null);
    try {
      await startConnect(target);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(null);
    }
  };

  const unplug = async () => {
    setBusy("disconnect");
    await disconnect();
    setBusy(null);
  };

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <header className="flex items-center gap-3">
        <AppMark className="size-11" />
        <div>
          <h1 className="text-display text-foreground">{APP_NAME} for Chrome</h1>
          <p className="text-cell text-muted-foreground">
            Settings · version {browser.runtime.getManifest().version}
            {IS_DEV_BUILD && " · development build"}
          </p>
        </div>
      </header>

      <div className="mt-8 grid gap-6">
        <Section title="Connection">
          {connected ? (
            <div className="grid gap-4">
              <div className="flex items-start gap-3">
                <Pill tone="success">Connected</Pill>
                <div className="min-w-0">
                  <p className="text-ui font-semibold text-foreground">{me.value ? `${me.value.name} · ${me.value.email}` : "Your portal account"}</p>
                  <p className="text-cell text-muted-foreground">
                    {portalHost(connected.origin)} · since {formatInstantDay(connected.connectedAt)}
                    {me.value?.device.label ? ` · ${me.value.device.label}` : ""}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" busy={busy === "disconnect"} onClick={() => void unplug()}>
                  <Unplug aria-hidden />
                  Disconnect this browser
                </Button>
                <Button variant="ghost" onClick={() => void browser.tabs.create({ url: `${connected.origin}/settings/devices` })}>
                  Connected devices
                  <ArrowUpRight aria-hidden />
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3">
              <p className="text-body text-foreground">This browser is not connected. You’ll confirm in a new tab with your portal sign-in. No password is needed.</p>
              {error && <ErrorLine message={error} />}
              <Button variant="primary" size="lg" className="justify-self-start" busy={busy === "connect"} onClick={() => void connect()}>
                Connect to the portal
              </Button>
            </div>
          )}
        </Section>

        <Section title="Portal address" description="Where this extension finds your portal.">
          {managed ? (
            <p className="flex items-center gap-2 text-body text-foreground">
              <Link2 aria-hidden className="size-4 text-muted-foreground" />
              {portalHost(managed)} <span className="text-muted-foreground">(set by your administrator)</span>
            </p>
          ) : IS_DEV_BUILD ? (
            <PortalChoice key={s.localPort} settings={s} connected={Boolean(connected)} onSave={(patch) => void save(patch)} />
          ) : (
            <p className="flex items-center gap-2 text-body text-foreground">
              <Link2 aria-hidden className="size-4 text-muted-foreground" />
              {portalHost(PRODUCTION_PORTAL)}
            </p>
          )}
        </Section>

        <Section title="Appearance">
          <Segmented<ThemeSetting>
            label="Theme"
            value={s.theme ?? "portal"}
            onChange={(theme) => void save({ theme })}
            options={[
              { value: "portal", label: "Same as portal" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
              { value: "system", label: "Match computer" },
            ]}
          />
        </Section>

        <Section title="Toolbar button" description="What happens when you click the extension in the Chrome toolbar.">
          <Segmented<ToolbarOpens>
            label="Clicking the toolbar button opens"
            value={s.toolbarOpens ?? "popup"}
            onChange={(toolbarOpens) => void save({ toolbarOpens })}
            options={[
              { value: "popup", label: "Quick view" },
              { value: "panel", label: "Side panel" },
            ]}
          />
          <p className="mt-2 text-cell text-muted-foreground">The side panel stays open while you work in other tabs. The quick view closes when you click away.</p>
        </Section>

        <Section title="Desktop notifications">
          <Switch
            checked={s.desktopNotifications ?? true}
            onChange={(desktopNotifications) => void save({ desktopNotifications })}
            label="Show new portal notifications on this computer"
            description="While Chrome is open. Approving and rejecting always happen inside the portal, never from a notification."
          />
        </Section>

        <Section title="Keyboard shortcuts" description="Change them on Chrome’s shortcuts page.">
          <ul className="grid gap-1">
            {shortcuts.map((c) => (
              <li key={c.name} className="flex min-h-10 items-center justify-between gap-3 border-b border-border py-1.5 last:border-0">
                <span className="text-body text-foreground">{c.label}</span>
                {c.shortcut ? (
                  <kbd className="rounded-xs border border-border-strong bg-muted px-2 py-0.5 font-sans text-cell font-semibold text-foreground tabular">{c.shortcut}</kbd>
                ) : OPTIONAL_COMMANDS.has(c.name) ? (
                  <span className="text-cell text-muted-foreground">Optional · not set</span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-cell font-medium text-warning">
                    <TriangleAlert aria-hidden className="size-4" />
                    Not set
                  </span>
                )}
              </li>
            ))}
          </ul>
          {shortcuts.some((c) => !c.shortcut && !OPTIONAL_COMMANDS.has(c.name)) && (
            <p className="mt-2 text-cell text-muted-foreground">A shortcut is “Not set” when another extension already uses it. Choose a different one.</p>
          )}
          <Button variant="outline" className="mt-3" onClick={() => void browser.tabs.create({ url: "chrome://extensions/shortcuts" })}>
            <Keyboard aria-hidden />
            Change shortcuts
          </Button>
        </Section>

        <Section title="Address bar">
          <p className="text-body text-foreground">
            Type <kbd className="rounded-xs border border-border-strong bg-muted px-1.5 font-sans font-semibold">kw</kbd> and a space in Chrome’s address bar. Then type a page name such as{" "}
            <strong className="font-semibold">leave</strong> or <strong className="font-semibold">approvals</strong>, or any words to search your tasks.
          </p>
        </Section>
      </div>
    </main>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const id = useId();
  return (
    <Group as="section" aria-labelledby={id} className="p-5">
      <h2 id={id} className="text-sub text-foreground">
        {title}
      </h2>
      {description && <p className="mt-0.5 text-cell text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
    </Group>
  );
}

function PortalChoice({ settings, connected, onSave }: { settings: Settings; connected: boolean; onSave: (patch: Partial<Settings>) => void }) {
  const portId = useId();
  const [port, setPort] = useState(String(settings.localPort));
  const portNumber = Number(port);
  const portOk = isValidPort(portNumber);
  return (
    <div className="grid gap-3">
      <Segmented
        label="Portal"
        value={settings.portal}
        onChange={(portal) => onSave({ portal })}
        options={[
          { value: "production", label: portalHost(PRODUCTION_PORTAL) },
          { value: "local", label: "Local development" },
        ]}
      />
      {settings.portal === "local" && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1.5">
            <label htmlFor={portId} className="text-colhead text-foreground">
              Port on localhost
            </label>
            <Input id={portId} inputMode="numeric" className="w-28 tabular" value={port} aria-invalid={!portOk || undefined} onChange={(e) => setPort(e.target.value.replace(/[^\d]/g, "").slice(0, 5))} />
          </div>
          <Button variant="outline" disabled={!portOk || portNumber === settings.localPort} onClick={() => onSave({ localPort: portNumber })}>
            Use port {portOk ? portNumber : ""}
          </Button>
        </div>
      )}
      <p className="text-cell text-muted-foreground">
        Now: <span className="font-medium text-foreground">{portalOrigin(settings)}</span>
        {connected && " · changing it disconnects this browser"}
      </p>
    </div>
  );
}
