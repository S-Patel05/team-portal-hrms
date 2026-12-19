"use client";

import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import Link from "next/link";
import { CircleAlert, Download, FileSpreadsheet, FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/shell/status-badge";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { cn } from "@/lib/utils";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import { useAction } from "@/modules/org/components/form-bits";
import { leadsMainTeam, ROSTER_COLUMNS, REQUIRED_COLUMNS, rosterColumnLabel, rosterProblemsCsv, type RosterPreview, type RosterRowResult } from "@/modules/org/roster";
import { EMPLOYMENT_TYPE_LABELS } from "@/modules/org/fields";
import { importRosterAction, previewRosterAction } from "../actions";

type ImportResult = Awaited<ReturnType<typeof importRosterAction>> extends { ok: true; data: infer D } | { ok: false } ? D : never;

const MAX_BYTES = 900 * 1024;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Stage({ n, title, done, children, id }: { n: number; title: string; done?: boolean; children: ReactNode; id?: string }) {
  return (
    <section aria-labelledby={`${id ?? `stage-${n}`}-title`} className="slab kw-settle" style={{ "--i": n } as React.CSSProperties}>
      <div className="slab__head flex items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "tabular grid size-7 shrink-0 place-items-center rounded-full text-meta font-bold",
            done ? "bg-ok-solid text-surface" : "border-[1.5px] border-dashed border-line-control text-ink-2",
          )}
        >
          {n}
        </span>
        <h2 id={`${id ?? `stage-${n}`}-title`} className="kw-sub text-ink">
          <span className="sr-only">Step {n}: </span>
          {title}
        </h2>
      </div>
      <div className="px-5 py-4 md:px-6">{children}</div>
    </section>
  );
}

function Option({ checked, onChange, label, help }: { checked: boolean; onChange: (v: boolean) => void; label: string; help: string }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} className="mt-0.5" aria-describedby={`${id}-help`} />
      <label htmlFor={id} className="grid gap-0.5">
        <span className="text-ui font-semibold text-ink">{label}</span>
        <span id={`${id}-help`} className="text-cell text-ink-2">
          {help}
        </span>
      </label>
    </div>
  );
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const usd = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/**
 * What the review shows for one row: everything the import will create, salary included, so nothing
 * is created that the person did not see (the values as read when the row has problems).
 */
function reviewRow(r: RosterRowResult) {
  const v = r.values;
  const p = r.person;
  const legal = `${v.legalFirstName ?? ""} ${v.legalLastName ?? ""}`.trim();
  const name = v.workName?.trim() || legal || "—";
  const start = p?.dateOfJoining ?? v.startDate?.trim();
  const type = p ? EMPLOYMENT_TYPE_LABELS[p.employmentType] : v.employmentType?.trim();
  const manager = p ? p.managerEmail : v.managerEmail?.trim();
  const salary = p ? (p.salaryUsd ? `${usd.format(p.salaryUsd as unknown as number)} a month` : null) : v.salaryUsd?.trim() ? `Salary: ${v.salaryUsd.trim()}` : null;
  const details = [start ? `Starts ${start}` : "No start date", type, manager ? `Reports to ${manager}` : "No manager", salary ?? "No salary"].filter(Boolean).join(" · ");
  const lead = p && leadsMainTeam(p) ? ` (leads ${p.teams[0]})` : "";
  const roleTeam = p ? `${ROLE_LABELS[p.role]}${p.teams.length ? ` · ${p.teams.join(", ")}` : ""}${lead}` : `${v.role?.trim() || "Employee"}${v.teams?.trim() ? ` · ${v.teams.trim()}` : ""}`;
  return { name, email: v.workEmail || "No work email", legal: v.workName?.trim() && legal ? legal : null, roleTeam, details };
}

function RowCheck({ r }: { r: RosterRowResult }) {
  return (
    <>
      {r.errors.length === 0 ? (
        <StatusBadge tone="ok" size="sm">
          Ready
        </StatusBadge>
      ) : (
        <ul className="grid gap-1">
          {r.errors.map((e, i) => (
            <li key={i} className="flex gap-1.5 text-ui text-ink">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {e.field !== "row" && <span className="font-semibold">{rosterColumnLabel(e.field)}: </span>}
                {e.message}
              </span>
            </li>
          ))}
        </ul>
      )}
      {r.errors.length === 0 && r.warnings.length > 0 && (
        <ul className="mt-1 grid gap-0.5">
          {r.warnings.map((w, i) => (
            <li key={i} className="text-cell text-ink-2">
              {w.message}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Roster import (Launch step 7): template → upload → dry run with problems per row → create. Nothing
 * is written until "Create N people", and that only runs on a file whose dry run found no problems.
 */
export function RosterImport({ domain, canTeams, canSalary, emailOn }: { domain: string; canTeams: boolean; canSalary: boolean; emailOn: boolean }) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [createTeams, setCreateTeams] = useState(canTeams);
  const [onboarding, setOnboarding] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [preview, setPreview] = useState<RosterPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const check = useAction();
  const create = useAction();

  const pick = (list: FileList | null) => {
    const f = list?.[0];
    if (!f) return;
    setPreview(null);
    setResult(null);
    if (!/\.(csv|txt|xlsx)$/i.test(f.name)) {
      setFileError("Choose a .csv or .xlsx file.");
      return;
    }
    if (f.size > MAX_BYTES) {
      setFileError("The file is larger than 900 KB. Split it into smaller files.");
      return;
    }
    setFileError(null);
    setFile(f);
  };
  const form = () => {
    const fd = new FormData();
    fd.set("file", file!);
    fd.set("createMissingTeams", createTeams ? "1" : "0");
    fd.set("startOnboarding", onboarding ? "1" : "0");
    fd.set("sendWelcome", welcome ? "1" : "0");
    return fd;
  };
  const runCheck = () => check.run(() => previewRosterAction(form()), { refresh: false, onSuccess: (p) => setPreview(p) });
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    pick(e.dataTransfer.files);
  };
  const problems = preview ? preview.rows.reduce((n, r) => n + r.errors.length, 0) + preview.fileErrors.length : 0;

  if (result) {
    return (
      <Stage n={4} title="Done" done id="import-done">
        <div className="grid gap-4" role="status">
          <p className="text-body text-ink">
            <span className="font-semibold">{plural(result.created.length, "person", "people")} created.</span>
            {result.teamsCreated.length > 0 && ` ${plural(result.teamsCreated.length, "new team")}: ${result.teamsCreated.join(", ")}.`}
            {result.welcomed > 0 && ` ${plural(result.welcomed, emailOn ? "welcome email" : "welcome message")} sent.`}
          </p>
          {result.failed.length > 0 && (
            <div className="rounded-[var(--r-control)] border border-[color-mix(in_oklab,var(--bad-solid)_45%,var(--line))] bg-bad-bg px-4 py-3">
              <p className="text-ui font-semibold text-bad-ink">{plural(result.failed.length, "person", "people")} could not be created</p>
              <ul className="mt-1.5 grid gap-1 text-ui text-ink">
                {result.failed.map((f) => (
                  <li key={f.line}>
                    Line {f.line}: {f.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.notes.length > 0 && (
            <div className="rounded-[var(--r-control)] border border-[color-mix(in_oklab,var(--wait-solid)_45%,var(--line))] bg-wait-bg px-4 py-3">
              <p className="text-ui font-semibold text-wait-ink">Check these</p>
              <ul className="mt-1.5 grid gap-1 text-ui text-ink">
                {result.notes.map((f, i) => (
                  <li key={i}>
                    Line {f.line}: {f.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/people">Open People</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/setup">Back to Launch</Link>
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setResult(null);
                setPreview(null);
                setFile(null);
              }}
            >
              Import another file
            </Button>
          </div>
        </div>
      </Stage>
    );
  }

  return (
    <div className="grid gap-5">
      <Stage n={1} title="Get the template">
        <p className="max-w-[62ch] text-ui text-ink-2">
          One row per person, under the headings. The Excel template shows an example person on its second sheet; only the first sheet is read. Fill it in Excel or Google
          Sheets, then save it as .xlsx or CSV.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href="/api/setup/roster-template?format=xlsx" download>
              <FileSpreadsheet aria-hidden /> Excel template
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href="/api/setup/roster-template?format=csv" download>
              <FileText aria-hidden /> CSV template
            </a>
          </Button>
        </div>
        <details className="group mt-4">
          <summary className="kw-control inline-flex min-h-10 cursor-pointer items-center rounded-[var(--r-control)] text-ui font-semibold text-action-ink fine:hover:underline">
            What goes in each column
          </summary>
          <div className="mt-2">
            <p className="mb-2 text-cell text-ink-2">
              For example: Leah Fischer, leah@{domain}, Team Lead, Delivery, starting 2026-01-15 on USD 1000 a month. Start your own file from the template; an example row left in
              is refused.
            </p>
            <Table containerProps={{ tabIndex: 0, role: "region", "aria-label": "What goes in each column", className: "kw-control rounded-[var(--r-control)]" }}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Column</TableHead>
                  <TableHead scope="col">What to write</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ROSTER_COLUMNS.map((c) => (
                  <TableRow key={c.key}>
                    <TableCell className="font-semibold whitespace-nowrap text-ink">
                      {c.header}
                      {(REQUIRED_COLUMNS as readonly string[]).includes(c.key) && <span className="font-normal text-ink-muted"> · required</span>}
                    </TableCell>
                    <TableCell className="whitespace-normal text-ink-2">
                      {c.key === "workEmail" ? `On ${domain}. Used to sign in.` : c.key === "salaryUsd" && !canSalary ? "Only a Super Admin can import salaries." : c.help || "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
      </Stage>

      <Stage n={2} title="Upload your file" done={Boolean(file)}>
        <label
          htmlFor={inputId}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex min-h-[7.5rem] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[var(--r-control)] border border-dashed border-line-strong px-4 py-6 text-center transition-colors duration-(--dur-ui)",
            "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
            dragging && "border-ink bg-raised",
          )}
        >
          <Upload className="size-5 text-ink-2" aria-hidden />
          <span className="text-ui font-semibold text-ink">{file ? "Choose a different file" : "Choose your roster file"}</span>
          <span className="text-cell text-ink-2">Drop it here, or press to choose. CSV or .xlsx, up to 900 KB.</span>
          <input ref={inputRef} id={inputId} type="file" accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(e) => pick(e.target.files)} />
        </label>
        {fileError && (
          <p role="alert" className="mt-2 flex items-center gap-1.5 text-cell text-bad">
            <CircleAlert aria-hidden className="size-4" /> {fileError}
          </p>
        )}
        {file && (
          <div className="mt-3 flex items-center gap-2 rounded-[var(--r-control)] border border-line px-3 py-2">
            <FileSpreadsheet aria-hidden className="size-4 text-ink-2" />
            <span className="min-w-0 flex-1 truncate text-ui text-ink">{file.name}</span>
            <span className="tabular text-meta text-ink-muted">{Math.max(1, Math.round(file.size / 1024))} KB</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${file.name}`}
              onClick={() => {
                setFile(null);
                setPreview(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              <X aria-hidden />
            </Button>
          </div>
        )}
        <fieldset className="mt-4 grid gap-2">
          <legend className="mb-1 text-label text-ink-2">Options</legend>
          {canTeams && (
            <Option
              checked={createTeams}
              onChange={(v) => {
                setCreateTeams(v);
                setPreview(null);
              }}
              label="Create teams that do not exist yet"
              help="Otherwise an unknown team name is a problem to fix."
            />
          )}
          <Option checked={onboarding} onChange={setOnboarding} label="Start an onboarding checklist for each person" help="Useful for new joiners. Leave it off for people who already work here." />
          <Option
            checked={welcome}
            onChange={setWelcome}
            label="Send each person a welcome email"
            help={emailOn ? "They get the sign-in link right after they are created." : "Email is off on this server, so only an Inbox message is created."}
          />
        </fieldset>
        <div className="mt-4">
          <Button variant={preview ? "outline" : "default"} disabled={!file || check.pending} onClick={runCheck}>
            {check.pending ? "Checking…" : preview ? "Check the file again" : "Check the file"}
          </Button>
          {!file && <p className="mt-1.5 text-cell text-ink-2">Choose a file to continue.</p>}
          <p className="mt-1.5 text-cell text-ink-2">This is a dry run. Nothing is saved.</p>
        </div>
      </Stage>

      {preview && (
        <Stage n={3} title="Review and create" done={preview.ready} id="import-review">
          <div className="grid gap-4">
            <p className="text-body text-ink" role="status">
              {preview.ready ? (
                <>
                  <span className="font-semibold">{plural(preview.valid, "person is", "people are")} ready.</span> No problems found.
                  {preview.teamsToCreate.length > 0 && ` ${plural(preview.teamsToCreate.length, "new team")} will be created: ${preview.teamsToCreate.join(", ")}.`}
                </>
              ) : (
                <>
                  <span className="font-semibold">{plural(problems, "problem")} to fix.</span> {plural(preview.valid, "row is", "rows are")} ready. Fix the file, then check it again.
                </>
              )}
            </p>
            {preview.fileErrors.length > 0 && (
              <ul className="grid gap-1 rounded-[var(--r-control)] border border-[color-mix(in_oklab,var(--bad-solid)_45%,var(--line))] bg-bad-bg px-4 py-3 text-ui text-ink">
                {preview.fileErrors.map((e) => (
                  <li key={e} className="flex gap-2">
                    <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" /> {e}
                  </li>
                ))}
              </ul>
            )}
            {preview.ignoredColumns.length > 0 && <p className="text-cell text-ink-2">Ignored columns: {preview.ignoredColumns.join(", ")}.</p>}
            {preview.teamsWithoutLead.length > 0 && (
              <p className="flex gap-2 text-ui text-ink">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-wait-solid" />
                <span>
                  {preview.teamsWithoutLead.length === 1 ? `The new team ${preview.teamsWithoutLead[0]} will have no lead.` : `The new teams ${preview.teamsWithoutLead.join(", ")} will have no lead.`} Leave
                  and reports go to team leads. Give someone the Team Lead role with that team first in Teams, or pick a lead in Teams later.
                </span>
              </p>
            )}
            {preview.rows.length > 0 && (
              <>
                {/* Phones: one card per person (a five-column table does not fit 390px). */}
                <ul className="grid gap-2 md:hidden" aria-label="People in the file">
                  {preview.rows.map((r) => {
                    const row = reviewRow(r);
                    return (
                      <li key={r.line} className={cn("rounded-[var(--r-control)] border border-line px-3.5 py-3", r.errors.length > 0 && "bg-bad-bg")}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold [overflow-wrap:anywhere] text-ink">{row.name}</p>
                            <p className="text-cell [overflow-wrap:anywhere] text-ink-2">{row.email}</p>
                          </div>
                          <span className="tabular shrink-0 text-meta text-ink-muted">Line {r.line}</span>
                        </div>
                        {row.legal && <p className="mt-0.5 text-meta text-ink-muted">Legal name: {row.legal}</p>}
                        <p className="mt-1.5 text-cell text-ink-2">{row.roleTeam}</p>
                        <p className="text-cell text-ink-2">{row.details}</p>
                        <div className="mt-2">
                          <RowCheck r={r} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <Table containerProps={{ tabIndex: 0, role: "region", "aria-label": "People in the file", className: "hidden md:block kw-control rounded-[var(--r-control)]" }}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col" className="w-14">
                        Line
                      </TableHead>
                      <TableHead scope="col" className="w-[28%]">Person</TableHead>
                      <TableHead scope="col">Role and team</TableHead>
                      <TableHead scope="col">Start, manager and pay</TableHead>
                      <TableHead scope="col">Check</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.rows.map((r) => {
                      const row = reviewRow(r);
                      return (
                        <TableRow key={r.line} className={cn(r.errors.length > 0 && "bg-bad-bg")}>
                          <TableCell className="tabular py-2.5 align-top text-ink-2">{r.line}</TableCell>
                          <TableCell className="py-2.5 align-top whitespace-normal">
                            <span className="block font-semibold [overflow-wrap:anywhere] text-ink">{row.name}</span>
                            <span className="block [overflow-wrap:anywhere] text-ink-2">{row.email}</span>
                            {row.legal && <span className="block text-meta text-ink-muted">Legal name: {row.legal}</span>}
                          </TableCell>
                          <TableCell className="py-2.5 align-top whitespace-normal text-ink-2">{row.roleTeam}</TableCell>
                          <TableCell className="py-2.5 align-top whitespace-normal text-ink-2">{row.details}</TableCell>
                          <TableCell className="py-2.5 align-top whitespace-normal">
                            <RowCheck r={r} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {preview.ready ? (
                <ConfirmDialog
                  title={`Create ${plural(preview.valid, "person", "people")}?`}
                  description={`They are added to People and can sign in with Google.${welcome ? (emailOn ? " Each person gets a welcome email." : " Each person gets a welcome message in their Inbox.") : " No email is sent."} To remove someone later, archive their record.`}
                  confirmLabel={`Create ${plural(preview.valid, "person", "people")}`}
                  cancelLabel="Not yet"
                  onConfirm={async () => {
                    const r = await create.run(() => importRosterAction(form()), { success: (d) => `${plural(d.created.length, "person", "people")} created` });
                    if (r) setResult(r);
                    return r !== null;
                  }}
                  trigger={<Button>Create {plural(preview.valid, "person", "people")}</Button>}
                />
              ) : (
                <Button variant="outline" onClick={() => downloadText("roster-problems.csv", rosterProblemsCsv(preview))}>
                  <Download aria-hidden /> Download the problems
                </Button>
              )}
            </div>
          </div>
        </Stage>
      )}
    </div>
  );
}
