"use client";

import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { useAction } from "@/modules/exports/components/use-action";
import { startKitDraftAction } from "../actions";

/** Starts a draft version. `node` only when it is the screen's one primary (first-time setup); otherwise outline. */
export function StartDraftButton({ label, variant = "node", phoneNode }: { label: string; variant?: "node" | "default" | "outline"; phoneNode?: boolean }) {
  const { run, pending } = useAction();
  const start = () => run(startKitDraftAction, {}, { success: "Draft version started. Changes stay private until you publish." });
  // As the masthead's node it moves into the phone bar's raised tile below md (§10).
  useMobileNode(phoneNode ? { label, icon: Play, disabled: pending, onSelect: start } : null);
  return (
    <Button variant={variant} className={cn(phoneNode && "hidden md:inline-flex")} onClick={start} disabled={pending}>
      {pending && <Spinner data-icon="inline-start" />} {label}
    </Button>
  );
}
