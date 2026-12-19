import { forbidden } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { can, requirePageActor } from "@/platform/authz";
import { formatBinding, parseBinding } from "@/platform/shortcuts/keys";
import { defaultBindings, SHORTCUT_ACTIONS, SHORTCUT_GROUPS } from "@/platform/shortcuts/registry";

export const metadata = { title: "Default keyboard shortcuts" };

const keysFor = (a: (typeof SHORTCUT_ACTIONS)[number], platform: "mac" | "other") =>
  defaultBindings(a, platform)
    .map((s) => formatBinding(parseBinding(s)!, platform))
    .join(" or ") || "—";

/**
 * The company's default shortcut map for admins (KEY-05): every action, unfiltered by
 * permission, with the Mac and the Windows keys side by side. Read-only and printable. It
 * never shows anyone's personal changes; those stay private to each person.
 */
export default async function DefaultShortcutsPage() {
  const actor = await requirePageActor();
  if (!can(actor, "settings.manage") && !can(actor, "roles.manage")) forbidden();
  return (
    <>
      <PageHeader
        title="Default keyboard shortcuts"
        folio="Admin"
        standfirst="The keys everyone starts with. People can change their own keys in Settings; their changes are private and not shown here."
      />
      <div className="kw-settle grid max-w-5xl gap-6" style={{ "--i": 1 } as React.CSSProperties}>
        {SHORTCUT_GROUPS.map((g, gi) => {
          const rows = SHORTCUT_ACTIONS.filter((a) => a.group === g);
          if (!rows.length) return null;
          return (
            <Section key={g} title={g} index={gi + 1}>
              <table className="w-full table-fixed text-left text-cell">
                <caption className="sr-only">{g} shortcuts</caption>
                <thead>
                  <tr className="border-b border-line text-colhead text-ink-muted">
                    <th scope="col" className="py-2 pr-4 font-semibold w-[44%]">
                      Action
                    </th>
                    <th scope="col" className="py-2 pr-4 font-semibold w-[15%]">
                      Mac
                    </th>
                    <th scope="col" className="py-2 pr-4 font-semibold w-[17%]">
                      Windows and Linux
                    </th>
                    <th scope="col" className="py-2 font-semibold">
                      Works
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 pr-4 text-ink">
                        {a.label}
                        {a.description && <span className="block text-ink-muted">{a.description}</span>}
                      </td>
                      <td className="tabular py-2 pr-4 break-words text-ink">{keysFor(a, "mac")}</td>
                      <td className="tabular py-2 pr-4 break-words text-ink">{keysFor(a, "other")}</td>
                      <td className="py-2 text-ink-muted">{a.scope === "list" ? "In a list or table" : a.handler.kind === "local" ? "On its page" : a.allowInInputs ? "Everywhere, even while typing" : "Everywhere, not while typing"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          );
        })}
      </div>
    </>
  );
}
