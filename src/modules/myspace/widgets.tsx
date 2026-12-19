import Link from "next/link";
import { AlarmClock, Lock } from "lucide-react";
import type { DashboardWidget } from "@/platform/dashboard";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { cn } from "@/lib/utils";
import { canUseMySpace } from "./access";
import { glance } from "./service";
import { describeDue } from "./time";
import { TodoQuickAdd } from "./components/quick-add";
import { GlanceRows } from "./components/glance-rows";

/**
 * Module "myspace" Home card (ME-01): a compact look at the person's own space (today's to-dos, the
 * next reminder) and a one-line quick add. Renders nothing for anyone viewing as the person.
 */
export const widgets: DashboardWidget[] = [
  {
    id: "myspace.glance",
    title: "My space",
    order: 105,
    size: "sm",
    async render({ actor }) {
      if (!canUseMySpace(actor)) return null;
      const g = await glance(actor);
      const description = g.today === 0 ? "Nothing due today." : g.late ? `${g.today} for today, ${g.late} late.` : `${g.today} for today.`;
      return (
        <WidgetFrame title="My space" description={description} more={{ href: "/me", label: "Open" }}>
          <div className="flex flex-col gap-3">
            <GlanceRows
              rows={g.top.map((t) => {
                const due = t.dueDate ? describeDue(t.dueDate, t.dueTime, actor.timezone) : null;
                return { id: t.id, title: t.title, lateText: due?.late ? due.text : null };
              })}
            />
            {g.nextReminder && (
              <Link href={`/me?tab=reminders&r=${g.nextReminder.id}`} className="flex items-start gap-2 rounded-[10px] text-cell text-ink-2 outline-none fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-focus">
                <AlarmClock aria-hidden className="mt-0.5 size-4 shrink-0 text-a-teal" />
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{g.nextReminder.when}</span> · <span className={cn("break-words")}>{g.nextReminder.title}</span>
                </span>
              </Link>
            )}
            <TodoQuickAdd timeZone={actor.timezone} compact />
            <p className="flex items-center gap-1.5 text-meta text-ink-2">
              <Lock aria-hidden className="size-3.5 text-a-teal" />
              Only you can see this card.
            </p>
          </div>
        </WidgetFrame>
      );
    },
  },
];
