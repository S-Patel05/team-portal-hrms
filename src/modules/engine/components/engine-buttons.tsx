"use client";

import { useRouter } from "next/navigation";
import { FileText, RotateCcw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { useActionRunner } from "@/modules/clients/components/form-bits";
import { cancelRunAction, redigestSourceAction, resumeRunAction, sourceDownloadUrlAction, startIntakeBriefAction } from "../actions";

type Variant = "node" | "outline" | "quiet" | "tonal";

/** Starts the intake brief run. `node` only where it is the screen's one primary action. */
export function StartBriefButton({ projectId, label = "Write the intake brief", variant = "outline", size }: { projectId: string; label?: string; variant?: Variant; size?: "sm" | "default" | "lg" }) {
  const router = useRouter();
  const { run, pending } = useActionRunner();
  return (
    <Button
      variant={variant}
      size={size}
      disabled={pending}
      onClick={async () => {
        const res = await run(startBriefAction, { projectId }, { success: "Intake brief started" });
        if (res) router.push(`/projects/${projectId}/runs/${res.runId}`);
      }}
    >
      {pending && <Spinner data-icon="inline-start" />}
      {pending ? "Starting…" : label}
    </Button>
  );
}

// The action's name reads better as a verb in the button above.
const startBriefAction = startIntakeBriefAction;

export function CancelRunButton({ runId }: { runId: string }) {
  const router = useRouter();
  const { run } = useActionRunner();
  return (
    <ConfirmDialog
      title="Stop this run?"
      description="The current AI call is aborted. Completed steps keep their results and you can resume later."
      confirmLabel="Stop run"
      destructive
      onConfirm={async () => {
        const ok = await run(cancelRunAction, { runId }, { success: "Run stopped" });
        if (ok) router.refresh();
        return Boolean(ok);
      }}
      trigger={
        <Button variant="outline">
          <Square data-icon="inline-start" />
          Stop
        </Button>
      }
    />
  );
}

/** Resume is the one node on a stopped run's page. */
export function ResumeRunButton({ runId }: { runId: string }) {
  const router = useRouter();
  const { run, pending } = useActionRunner();
  return (
    <Button
      variant="node"
      disabled={pending}
      onClick={async () => {
        const ok = await run(resumeRunAction, { runId }, { success: "Resumed from the last finished step." });
        if (ok) router.refresh();
      }}
    >
      {pending && <Spinner data-icon="inline-start" />}
      Resume
    </Button>
  );
}

export function RedigestButton({ sourceId, size = "sm" }: { sourceId: string; size?: "sm" | "default" }) {
  const router = useRouter();
  const { run, pending } = useActionRunner();
  return (
    <Button
      size={size}
      variant="outline"
      disabled={pending}
      onClick={async () => {
        const ok = await run(redigestSourceAction, { sourceId }, { success: "Reading the source again." });
        if (ok) router.refresh();
      }}
    >
      {pending ? <Spinner data-icon="inline-start" /> : <RotateCcw data-icon="inline-start" />}
      Read again
    </Button>
  );
}

/** Mints a 60-second signed URL on click and opens it (never rendered into the page). */
export function DownloadSourceButton({ sourceId, size = "sm" }: { sourceId: string; size?: "sm" | "default" }) {
  const { run, pending } = useActionRunner();
  return (
    <Button
      size={size}
      variant="outline"
      disabled={pending}
      onClick={async () => {
        const res = await run(sourceDownloadUrlAction, { sourceId });
        if (res) window.location.assign(res.url);
      }}
    >
      {pending ? <Spinner data-icon="inline-start" /> : <FileText data-icon="inline-start" />}
      Download original
    </Button>
  );
}
