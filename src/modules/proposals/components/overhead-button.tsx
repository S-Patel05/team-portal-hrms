"use client";

import { Calculator } from "lucide-react";
import { Button } from "@/components/ui/button";
import { applyOverheadAction } from "../actions";
import { useAction } from "./use-action";

export function OverheadButton({ proposalId }: { proposalId: string }) {
  const { run, pending } = useAction();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() => run(applyOverheadAction, { proposalId }, { success: "Overhead set from the requirement estimates" })}
    >
      <Calculator /> Suggest overhead
    </Button>
  );
}
