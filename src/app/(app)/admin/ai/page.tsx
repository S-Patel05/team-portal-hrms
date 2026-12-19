import Link from "next/link";
import { forbidden } from "next/navigation";
import { Activity, Gauge, Info, KeyRound, Plus, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shell/page-header";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { KpiTile } from "@/components/shell/stat-card";
import { DateTimeText } from "@/components/shell/date-time-text";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { env } from "@/platform/env";
import { listProviderKeys, type SecretView } from "@/modules/vault/service";
import { getAiOverview, recentCalls, usageByMonth, usageByProject } from "@/modules/ai/service";
import { AI_TASKS, PROVIDER_LABELS, formatMicros, formatTokens, microsToUsd, monthKey, type AiProviderName } from "@/modules/ai/types";
import { compatibleEndpointsEnabled, latestChainCheck, listCredentials } from "@/modules/ai/credentials";
import { chainHasCredentials } from "@/modules/ai/chain-store";
import { CredentialChain } from "@/modules/ai/components/credential-chain";
import { BudgetForm, PriceDialog, ProviderKeyActions, TaskSettingRow, UsageMonthPicker } from "@/modules/ai/components/ai-admin";
import { cn } from "@/lib/utils";

export const metadata = { title: "AI and vault" };

const CHECK_TONE = { unchecked: "neutral", checking: "info", ok: "success", failed: "danger" } as const;
const CHECK_TEXT = { unchecked: "Not checked", checking: "Checking", ok: "Working", failed: "Check failed" } as const;

function monthLabel(m: string) {
  const [y, mo] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, mo - 1, 1)));
}

/** A provider as a ledger row: name · what it is for · key facts · state glyph + word · actions. */
function ProviderRow({ provider, secret, timeZone, canManage }: { provider: "anthropic" | "openai"; secret: SecretView | undefined; timeZone: string; canManage: boolean }) {
  return (
    <LedgerRow
      lines={2}
      className="max-md:grid-cols-1 max-md:gap-y-2 max-md:py-3"
      label={PROVIDER_LABELS[provider]}
      meta={
        secret ? (
          <span className="tabular">
            key ····{secret.last4} · v{secret.version} · {secret.rotatedAt ? "rotated" : "added"} <DateTimeText value={secret.rotatedAt ?? secret.createdAt} timeZone={timeZone} format="date" /> · last used{" "}
            {secret.lastUsedAt ? <DateTimeText value={secret.lastUsedAt} timeZone={timeZone} format="relative" /> : "never"}
            {secret.checkMessage ? ` · ${secret.checkMessage}` : ""}
          </span>
        ) : provider === "anthropic" ? (
          "Default provider · claude-opus-5-5 · paste a key from the console; it is sealed to the worker and never shown again"
        ) : (
          "Optional · basic parity behind the same interface"
        )
      }
      state={secret ? <StatusBadge tone={CHECK_TONE[secret.checkStatus]}>{CHECK_TEXT[secret.checkStatus]}</StatusBadge> : <StatusBadge tone="muted">Not connected</StatusBadge>}
      action={<ProviderKeyActions provider={provider} secretId={secret?.id ?? null} canManage={canManage} />}
    />
  );
}

/**
 * Operate (DIRECTION.md §11.13): a careful admin surface. Providers and models as ledger rows
 * with state words, the budget as a figure row with a single Ink meter, keys masked, usage and
 * prices as operate tables. The one node is Save budget, and only once something changed.
 */
const TABS = [
  { id: "overview", label: "Overview" },
  { id: "models", label: "Providers and models" },
  { id: "usage", label: "Usage" },
  { id: "prices", label: "Prices" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default async function AiAdminPage({ searchParams }: { searchParams: Promise<{ month?: string; tab?: string }> }) {
  const actor = await requirePageActor();
  const canAi = can(actor, "ai.manage");
  const canVault = can(actor, "vault.manage");
  if (!canAi && !canVault) forbidden();
  const { month: rawMonth, tab: rawTab } = await searchParams;
  const tab: Tab = TABS.find((t) => t.id === rawTab)?.id ?? (rawMonth ? "usage" : "overview");
  const keys = await listProviderKeys(actor);
  const active = (p: string) => keys.find((k) => k.provider === p && k.status === "active");
  const fake = env().AI_PROVIDER === "fake";
  const anthropic = active("anthropic");
  const openai = active("openai");
  const connected = [anthropic && "Anthropic", openai && "OpenAI"].filter(Boolean) as string[];

  if (!canAi) {
    // Key holders without AI access: the old one-key-per-provider form serves only while the chain
    // is empty. Once the chain holds a key, keys are managed there (it needs AI access too).
    const chainInUse = await chainHasCredentials();
    return (
      <>
        <PageHeader
          title="AI and vault"
          standfirst={
            chainInUse
              ? "AI keys are managed in the credential chain, which needs AI access as well as vault access. Keys are sealed to the worker; only their last four characters are ever shown."
              : connected.length
                ? `${connected.join(" and ")} ${connected.length === 1 ? "is" : "are"} connected. Keys are sealed to the worker; only their last four characters are ever shown.`
                : "No provider is connected yet. Keys are sealed to the worker; only their last four characters are ever shown."
          }
        />
        {!chainInUse && (
          <Section title="Providers" index={1}>
            <Ledger>
              <ProviderRow provider="anthropic" secret={anthropic} timeZone={actor.timezone} canManage={canVault} />
              <ProviderRow provider="openai" secret={openai} timeZone={actor.timezone} canManage={canVault} />
            </Ledger>
          </Section>
        )}
      </>
    );
  }

  const current = monthKey();
  const months = await usageByMonth(actor, 6);
  const month = rawMonth && /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : current;
  const [overview, byProject, calls, chain, check] = await Promise.all([getAiOverview(actor), usageByProject(actor, month), recentCalls(actor, 20), listCredentials(actor), latestChainCheck(actor)]);
  const { budget, spent, tasks, prices } = overview;
  const pct = budget.monthlyBudgetMicros > 0 ? Math.min(100, Math.round((spent / budget.monthlyBudgetMicros) * 100)) : 0;
  const models = prices.filter((p) => p.active && p.provider !== "fake").map((p) => ({ provider: p.provider as AiProviderName, modelId: p.modelId, label: p.label }));
  const monthOptions = [...new Set([current, ...months.map((m) => m.month)])].sort().reverse();
  const thisMonth = months.find((m) => m.month === current);
  const over = budget.monthlyBudgetMicros > 0 && pct >= budget.warnAtPercent;
  const working = chain.filter((c) => c.state === "working").length;
  const attention = chain.filter((c) => c.state === "needs_attention" || c.state === "failed").length;
  const chainProviders = [...new Set(chain.map((c) => PROVIDER_LABELS[c.provider]))];
  const chainSummary = chain.length
    ? `${chain.length} ${chain.length === 1 ? "key" : "keys"} in the chain, ${working} working${attention ? `, ${attention} ${attention === 1 ? "needs" : "need"} attention` : ""}`
    : connected.length
      ? `${connected.join(" and ")} ${connected.length === 1 ? "is" : "are"} connected`
      : "No API key is set up";

  const standfirst = `${monthLabel(current)}: ${formatMicros(spent)} spent${budget.monthlyBudgetMicros > 0 ? ` of ${formatMicros(budget.monthlyBudgetMicros)}` : ", no monthly limit"}${thisMonth ? ` across ${thisMonth.calls} ${thisMonth.calls === 1 ? "call" : "calls"}` : ""}. ${chainSummary}${fake ? "; this copy of the portal runs in practice mode" : ""}.`;

  const usageHead = "h-9 px-3 text-left text-colhead text-ink-muted first:pl-0 last:pr-0";
  const cell = "h-10 px-3 text-cell first:pl-0 last:pr-0";

  return (
    <>
      <PageHeader title="AI and vault" standfirst={standfirst} />

      <nav aria-label="AI and vault sections" className="-mx-4 mb-6 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0">
        <ul className="flex min-w-max gap-1">
          {TABS.map((t) => (
            <li key={t.id}>
              <Link
                href={t.id === "overview" ? "/admin/ai" : `/admin/ai?tab=${t.id}`}
                aria-current={tab === t.id ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex h-11 items-center border-b-2 px-3 text-ui whitespace-nowrap transition-[color,border-color] duration-(--dur-hover) ease-out",
                  tab === t.id ? "border-action font-semibold text-ink" : "border-transparent font-medium text-ink-2 fine:hover:text-ink",
                )}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="space-y-5">
        {fake && tab === "overview" && (
          <p role="status" className="flex items-start gap-2.5 rounded-lg border border-info-ink/20 bg-info-soft px-3 py-2.5 text-cell text-ink">
            <Info className="mt-0.5 size-4 shrink-0 text-info-ink" aria-hidden />
            <span>
              <span className="font-semibold">Practice mode.</span> AI answers come from a stand-in priced like the chosen model, so usage, budgets and progress behave as they would for real. Nothing is sent to an AI company.
            </span>
          </p>
        )}

        {tab === "overview" && (
          <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
            <KpiTile icon={Wallet} label={`AI spend, ${monthLabel(current)}`} value={formatMicros(spent)} hint={budget.monthlyBudgetMicros > 0 ? `${pct}% of ${formatMicros(budget.monthlyBudgetMicros)}` : "No monthly limit"} tone={over ? "attention" : "default"} />
            <KpiTile icon={Activity} label="Calls this month" value={thisMonth?.calls ?? 0} hint={thisMonth ? "Across every task" : "None yet"} />
            <KpiTile icon={Gauge} label="Cost limit per job" value={budget.perRunCapMicros > 0 ? formatMicros(budget.perRunCapMicros) : "—"} hint="No AI job goes over this" />
            <KpiTile
              icon={KeyRound}
              label="AI keys"
              value={chain.length}
              hint={chain.length ? (attention ? `${attention} ${attention === 1 ? "needs" : "need"} attention` : chainProviders.join(", ")) : fake ? "Practice mode" : "None yet"}
              tone={attention ? "attention" : "default"}
              href="/admin/ai?tab=models"
            />
          </div>
        )}

        {tab === "models" && (
          <>
        <Section title="AI keys, in the order they are tried" description="Every AI call tries these keys from the top. Only the background worker can open a key, and every use is logged." index={1}>
          <CredentialChain
            canManage={canAi}
            canManageKeys={canAi && canVault}
            compatibleEnabled={compatibleEndpointsEnabled()}
            models={models}
            check={check ? { status: check.status, message: check.message, attempts: check.attempts.map((a) => ({ label: a.label, outcome: a.outcome, message: a.message })) } : null}
            credentials={chain.map((c) => ({
              id: c.id,
              type: c.type,
              label: c.label,
              enabled: c.enabled,
              state: c.state,
              stateDetail: c.stateDetail,
              last4: c.last4,
              keyVersion: c.keyVersion,
              baseUrl: c.baseUrl,
              authHeader: c.authHeader,
              modelMap: c.modelMap,
              defaultModel: c.defaultModel,
              monthlyCapMicros: c.monthlyCapMicros,
              monthSpentMicros: c.monthSpentMicros,
              coolingUntil: c.coolingUntil ? c.coolingUntil.toISOString() : null,
              testMessage: c.testMessage,
            }))}
          />
        </Section>
        {chain.length === 0 && connected.length > 0 && (
          <Section title="Older keys" description="These still work while the list above is empty. Add them to the list to set their order." index={2}>
            <Ledger>
              {anthropic && <ProviderRow provider="anthropic" secret={anthropic} timeZone={actor.timezone} canManage={canVault} />}
              {openai && <ProviderRow provider="openai" secret={openai} timeZone={actor.timezone} canManage={canVault} />}
            </Ledger>
          </Section>
        )}
          </>
        )}

        {tab === "overview" && (
          <>
        <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Section title="Budget" description={monthLabel(current)} index={2}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="kw-figure-sm text-ink">{formatMicros(spent)}</span>
              <span className="text-cell text-ink-muted">{budget.monthlyBudgetMicros > 0 ? `of ${formatMicros(budget.monthlyBudgetMicros)} · ${pct}% used` : "spent · no monthly limit"}</span>
              {over && <StatusBadge tone="warning">Past the {budget.warnAtPercent}% warning</StatusBadge>}
            </div>
            {budget.monthlyBudgetMicros > 0 && (
              <div className="mt-3">
                <div className="relative h-2 w-full rounded-full bg-slab-2" role="img" aria-label={`${pct}% of the monthly AI budget used`}>
                  <span className={cn("absolute inset-y-0 left-0 rounded-full", over ? "bg-warn-dot" : "bg-chart-1")} style={{ width: `${Math.max(1, pct)}%` }} />
                  <span aria-hidden className="absolute top-[-3px] bottom-[-3px] w-0.5 rounded-full bg-warn-dot" style={{ left: `${budget.warnAtPercent}%` }} />
                </div>
                <p className="mt-1.5 text-cell text-ink-muted">AI jobs stop, with a notice, before a call that would go over the budget or their own limit. The gold mark shows the {budget.warnAtPercent}% warning.</p>
              </div>
            )}
            <div className="mt-5 border-t border-line pt-4">
              <BudgetForm monthlyUsd={microsToUsd(budget.monthlyBudgetMicros)} perRunUsd={microsToUsd(budget.perRunCapMicros)} warnAt={budget.warnAtPercent} />
            </div>
          </Section>

          <Section title="Usage by month" count={months.length ? `last ${months.length}` : undefined} index={3}>
            {months.length === 0 ? (
              <p className="text-body text-ink-muted">Nothing yet. Usage appears as soon as AI reads a source or answers in Ask AI.</p>
            ) : (
              <Table>
                <TableCaption className="sr-only">AI usage by month</TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead className={usageHead}>Month</TableHead>
                    <TableHead className={cn(usageHead, "text-right")}>Calls</TableHead>
                    <TableHead className={cn(usageHead, "text-right")}>Words read<span className="block text-micro font-normal">new / reused</span></TableHead>
                    <TableHead className={cn(usageHead, "text-right")}>Words written<span className="block text-micro font-normal">answer / thinking</span></TableHead>
                    <TableHead className={cn(usageHead, "text-right")}>Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {months.map((m) => (
                    <TableRow key={m.month}>
                      <TableCell className={cell}>
                        <Link href={`/admin/ai?month=${m.month}`} className={cn("text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline", m.month === month && "font-semibold")} aria-current={m.month === month ? "true" : undefined}>
                          {monthLabel(m.month)}
                        </Link>
                      </TableCell>
                      <TableCell className={cn(cell, "tabular text-right")}>{m.calls}</TableCell>
                      <TableCell className={cn(cell, "tabular text-right text-ink-muted")}>
                        {formatTokens(m.inputTokens)} / {formatTokens(m.cacheReadTokens + m.cacheWriteTokens)}
                      </TableCell>
                      <TableCell className={cn(cell, "tabular text-right text-ink-muted")}>
                        {formatTokens(m.outputTokens)} / {formatTokens(m.thinkingTokens)}
                      </TableCell>
                      <TableCell className={cn(cell, "tabular text-right text-ink")}>{formatMicros(m.costMicros)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </div>
          </>
        )}

        {tab === "models" && (
          <>
        <Section title="Models by task" description="Which model does each job, how hard it thinks, and how long its answers may be. Technical names are under Details on each row." index={4}>
          <ul className="ledger">
            {AI_TASKS.map((t) => {
              const s = tasks.find((x) => x.taskKey === t.key)!;
              return <TaskSettingRow key={t.key} task={t} models={models} initial={{ provider: s.provider, model: s.model, effort: s.effort, maxOutputTokens: s.maxOutputTokens }} />;
            })}
          </ul>
        </Section>
          </>
        )}

        {tab === "usage" && (
          <>
        <Section title="Usage by project" description={`${monthLabel(month)}, from the providers’ own usage figures at the price in force at the time.`} index={5} actions={<UsageMonthPicker month={month} options={monthOptions.map((m) => ({ value: m, label: monthLabel(m) }))} />}>
          {byProject.length === 0 ? (
            <p className="text-body text-ink-muted">No usage in {monthLabel(month)}.</p>
          ) : (
            <Table>
              <TableCaption className="sr-only">AI usage by project for {monthLabel(month)}</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className={usageHead}>Project</TableHead>
                  <TableHead className={cn(usageHead, "text-right")}>Calls</TableHead>
                  <TableHead className={cn(usageHead, "text-right")}>Tokens</TableHead>
                  <TableHead className={cn(usageHead, "text-right")}>Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {byProject.map((p) => (
                  <TableRow key={p.projectId ?? "none"}>
                    <TableCell className={cell}>
                      {p.projectId ? (
                        <Link href={`/projects/${p.projectId}`} className="text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
                          {p.projectName}
                        </Link>
                      ) : (
                        p.projectName
                      )}
                      {p.clientName && <span className="text-ink-muted"> · {p.clientName}</span>}
                    </TableCell>
                    <TableCell className={cn(cell, "tabular text-right")}>{p.calls}</TableCell>
                    <TableCell className={cn(cell, "tabular text-right text-ink-muted")}>{formatTokens(p.tokens)}</TableCell>
                    <TableCell className={cn(cell, "tabular text-right text-ink")}>{formatMicros(p.costMicros)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Recent calls" count={calls.length || undefined} index={6}>
          {calls.length === 0 ? (
            <p className="text-body text-ink-muted">No calls recorded yet.</p>
          ) : (
            <Table>
              <TableCaption className="sr-only">Most recent AI calls</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className={usageHead}>When</TableHead>
                  <TableHead className={usageHead}>Task</TableHead>
                  <TableHead className={usageHead}>Model</TableHead>
                  <TableHead className={usageHead}>Project · by</TableHead>
                  <TableHead className={cn(usageHead, "text-right")}>Words read<span className="block text-micro font-normal">new / reused / stored</span></TableHead>
                  <TableHead className={cn(usageHead, "text-right")}>Words written<span className="block text-micro font-normal">answer / thinking</span></TableHead>
                  <TableHead className={cn(usageHead, "text-right")}>Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {calls.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className={cn(cell, "whitespace-nowrap text-ink-muted")}>
                      <DateTimeText value={c.createdAt} timeZone={actor.timezone} format="relative" />
                    </TableCell>
                    <TableCell className={cell}>
                      {AI_TASKS.find((t) => t.key === c.taskKey)?.label ?? (c.taskKey === "chain_test" ? "Key test" : c.taskKey)}
                      {c.outcome !== "ok" && (
                        <StatusBadge tone={c.outcome === "error" ? "danger" : "warning"} className="ml-2">
                          {c.outcome}
                        </StatusBadge>
                      )}
                    </TableCell>
                    <TableCell className={cn(cell, "whitespace-nowrap")} title={c.chainNote ?? undefined}>
                      {c.model}
                      {c.provider === "fake" ? <span className="text-ink-muted"> · practice mode</span> : c.credentialLabel ? <span className="text-ink-muted"> · {c.credentialLabel}</span> : null}
                      {c.chainNote && <StatusBadge tone="info" size="sm" className="ml-2">failover</StatusBadge>}
                    </TableCell>
                    <TableCell className={cn(cell, "max-w-56 truncate text-ink-muted")}>{[c.projectName, c.employeeName].filter(Boolean).join(" · ") || "Platform"}</TableCell>
                    <TableCell className={cn(cell, "tabular text-right whitespace-nowrap text-ink-muted")}>
                      {formatTokens(c.inputTokens)} / {formatTokens(c.cacheReadTokens)} / {formatTokens(c.cacheWrite5mTokens + c.cacheWrite1hTokens)}
                    </TableCell>
                    <TableCell className={cn(cell, "tabular text-right whitespace-nowrap text-ink-muted")}>
                      {formatTokens(c.outputTokens)} / {formatTokens(c.thinkingTokens)}
                    </TableCell>
                    <TableCell className={cn(cell, "tabular text-right text-ink")}>{formatMicros(c.costMicros)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>
          </>
        )}

        {tab === "prices" && (
          <>
        <Section
          title="Price table"
          description="USD per million tokens. Check against the providers’ pricing pages when models change."
          index={7}
          actions={
            <PriceDialog
              trigger={
                <Button size="sm" variant="outline">
                  <Plus data-icon="inline-start" />
                  Add model
                </Button>
              }
            />
          }
        >
          <Table>
            <TableCaption className="sr-only">Model prices</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead className={usageHead}>Model</TableHead>
                <TableHead className={cn(usageHead, "text-right")}>Input</TableHead>
                <TableHead className={cn(usageHead, "text-right")}>Output</TableHead>
                <TableHead className={cn(usageHead, "text-right")}>Cache read</TableHead>
                <TableHead className={cn(usageHead, "text-right")}>Write 5 min / 1 h</TableHead>
                <TableHead className={cn(usageHead, "text-right")}>
                  <span className="sr-only">Edit</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {prices.map((p) => (
                <TableRow key={p.id} className={cn(!p.active && "text-ink-muted")}>
                  <TableCell className={cell}>
                    {p.label}
                    <span className="text-ink-muted">
                      {" "}
                      · {PROVIDER_LABELS[p.provider]} · {p.modelId}
                      {!p.active && " · hidden"}
                    </span>
                  </TableCell>
                  <TableCell className={cn(cell, "tabular text-right")}>${microsToUsd(p.inputPerMTok).toFixed(2)}</TableCell>
                  <TableCell className={cn(cell, "tabular text-right")}>${microsToUsd(p.outputPerMTok).toFixed(2)}</TableCell>
                  <TableCell className={cn(cell, "tabular text-right")}>${microsToUsd(p.cacheReadPerMTok).toFixed(3)}</TableCell>
                  <TableCell className={cn(cell, "tabular text-right")}>
                    ${microsToUsd(p.cacheWrite5mPerMTok).toFixed(2)} / ${microsToUsd(p.cacheWrite1hPerMTok).toFixed(2)}
                  </TableCell>
                  <TableCell className={cn(cell, "text-right")}>
                    {p.provider !== "fake" && (
                      <PriceDialog
                        initial={{
                          id: p.id,
                          provider: p.provider as AiProviderName,
                          modelId: p.modelId,
                          label: p.label,
                          inputUsd: microsToUsd(p.inputPerMTok),
                          outputUsd: microsToUsd(p.outputPerMTok),
                          cacheReadUsd: microsToUsd(p.cacheReadPerMTok),
                          cacheWrite5mUsd: microsToUsd(p.cacheWrite5mPerMTok),
                          cacheWrite1hUsd: microsToUsd(p.cacheWrite1hPerMTok),
                          active: p.active,
                        }}
                        trigger={
                          <Button size="xs" variant="quiet" aria-label={`Edit ${p.label} prices`}>
                            Edit
                          </Button>
                        }
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
          </>
        )}
      </div>
    </>
  );
}
