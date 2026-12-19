import Link from "next/link";
import { AlarmClock, NotebookText, SquareCheck, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { PermissionState } from "@/components/shell/permission-state";
import { cn } from "@/lib/utils";
import { requirePageActor } from "@/platform/authz";
import { canUseMySpace, PRIVATE_MESSAGE } from "@/modules/myspace/access";
import { TODO_VIEWS, type TodoView } from "@/modules/myspace/constants";
import { findTodo, glance, listNotes, listReminders, listTodos, noteTags, todoCounts } from "@/modules/myspace/service";
import { MySpaceLive } from "@/modules/myspace/components/live";
import { NotesPanel } from "@/modules/myspace/components/notes";
import { RemindersPanel } from "@/modules/myspace/components/reminders";
import { TodosPanel } from "@/modules/myspace/components/todos";

export const metadata = { title: "My space" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const TABS: { id: "todos" | "notes" | "reminders"; label: string; icon: LucideIcon }[] = [
  { id: "todos", label: "To-dos", icon: SquareCheck },
  { id: "notes", label: "Notes", icon: NotebookText },
  { id: "reminders", label: "Reminders", icon: AlarmClock },
];

/**
 * My space (ME-01..05): the person's own to-dos, notes and reminders. Nobody else can open it: a
 * manager, an admin, a Super Admin, or anyone viewing as this person sees the privacy screen and no
 * data is read at all.
 */
export default async function MySpacePage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requirePageActor();

  if (!canUseMySpace(actor)) {
    return (
      <div className="mx-auto flex max-w-(--content-max) flex-col gap-6">
        <PageHeader title="My space" standfirst="Private to-dos, notes and reminders." />
        <PermissionState
          title={actor.impersonator ? `${actor.name.split(" ")[0]}’s space is private.` : "This space is private."}
          description={actor.impersonator ? `${PRIVATE_MESSAGE} Viewing as someone never opens it.` : PRIVATE_MESSAGE}
        />
      </div>
    );
  }

  const sp = await searchParams;
  const tabRaw = one(sp.tab);
  const tab = tabRaw === "notes" || tabRaw === "reminders" ? tabRaw : "todos";
  const viewRaw = one(sp.view);
  const counts = await todoCounts(actor);
  const todoId = one(sp.todo);
  const focus = tab === "todos" && todoId ? await findTodo(actor, todoId) : null;
  const view: TodoView = (TODO_VIEWS as readonly string[]).includes(viewRaw ?? "")
    ? (viewRaw as TodoView)
    : focus
      ? focus.view
      : counts.today === 0 && counts.someday > 0
        ? "someday"
        : "today";
  const g = await glance(actor);

  const late = counts.late ? `${counts.late === 1 ? "One to-do is" : `${counts.late} to-dos are`} late. ` : "";
  const next = g.nextReminder ? `Next reminder: ${g.nextReminder.when}, “${g.nextReminder.title}”.` : "No reminders coming up.";
  const standfirst = `${late}${next}`;

  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      <MySpaceLive employeeId={actor.employeeId} />
      <PageHeader title="My space" standfirst={standfirst} />

      <nav aria-label="My space" data-tour="me.tabs" className="-mt-3 flex h-11 items-stretch gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => {
          const on = t.id === tab;
          return (
            <Link
              key={t.id}
              href={`/me?tab=${t.id}`}
              aria-current={on ? "page" : undefined}
              scroll={false}
              className={cn(
                "relative inline-flex items-center gap-1.5 rounded-t-[10px] px-3 text-ui font-medium whitespace-nowrap text-ink-2 outline-none fine:hover:bg-raised fine:hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus coarse:px-4",
                "after:absolute after:inset-x-2.5 after:-bottom-px after:h-[3px] after:rounded-t-[3px] after:bg-action after:opacity-0",
                on && "font-semibold text-ink after:opacity-100",
              )}
            >
              <t.icon aria-hidden className="size-4" />
              {t.label}
            </Link>
          );
        })}
      </nav>

      {tab === "todos" && <TodosPanel todos={await listTodos(actor, view)} counts={counts} view={view} focus={focus} timeZone={actor.timezone} canMoveToActionItems={actor.permissions.has("tasks.self")} />}
      {tab === "notes" && <NotesTab actor={actor} sp={sp} />}
      {tab === "reminders" && <RemindersTab actor={actor} />}
    </div>
  );
}

async function NotesTab({ actor, sp }: { actor: Awaited<ReturnType<typeof requirePageActor>>; sp: SP }) {
  const q = one(sp.q)?.slice(0, 120) ?? "";
  const tag = one(sp.tag)?.slice(0, 30) || null;
  const hidden = one(sp.hidden) === "1";
  const [notes, tags] = await Promise.all([listNotes(actor, { q, tag: tag ?? undefined, hidden }), noteTags(actor)]);
  return <NotesPanel notes={notes} tags={tags} q={q} tag={tag} hidden={hidden} timeZone={actor.timezone} />;
}

async function RemindersTab({ actor }: { actor: Awaited<ReturnType<typeof requirePageActor>> }) {
  const { upcoming, earlier } = await listReminders(actor);
  return <RemindersPanel upcoming={upcoming} earlier={earlier} timeZone={actor.timezone} />;
}
