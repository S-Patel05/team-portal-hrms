"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createProposalAction } from "../actions";
import { defaultDocumentTitle, defaultSetupFor, type DocKind, type NamingPreset } from "../model";
import { DocKindField, NamingField, PricingField, SetupBadges, VersionsField, type SetupDraft } from "./setup-fields";
import { useAction } from "./use-action";

type Spec = { id: string; title: string; baselineLabel: string; recommendedPreset: NamingPreset; requirementCount: number };

const defaultTitle = defaultDocumentTitle;

/**
 * "Create client document": a two-step setup. Step 1 picks the specification, the document type and the title;
 * step 2 the versions, their names and whether client copies carry pricing. Every choice can be changed later in
 * the document's setup, until its client document is issued.
 */
export function CreateClientDocumentDialog({ projectId, projectName, specs, trigger }: { projectId: string; projectName: string; specs: Spec[]; trigger: ReactNode }) {
  const router = useRouter();
  const { run, pending, fieldError } = useAction();
  const [open, setOpen] = useState(false);
  // Phones: the bar's raised node starts a client document.
  useMobileNode({ label: "New client document", icon: Plus, when: ["engine"], onSelect: () => setOpen(true) });
  const [step, setStep] = useState<1 | 2>(1);
  const [specId, setSpecId] = useState(specs[0]?.id ?? "");
  const spec = specs.find((s) => s.id === specId);
  const [title, setTitle] = useState(defaultTitle(projectName, "proposal"));
  const [titleEdited, setTitleEdited] = useState(false);
  const [setup, setSetup] = useState<SetupDraft>(() => ({ ...defaultSetupFor("proposal"), namingPreset: specs[0]?.recommendedPreset ?? "essential" }));
  const [presetTouched, setPresetTouched] = useState(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (open) stepHeading.current?.focus();
  }, [step, open]);

  const reset = () => {
    setStep(1);
    setTitleEdited(false);
    setPresetTouched(false);
    setTitle(defaultTitle(projectName, "proposal"));
    setSetup({ ...defaultSetupFor("proposal"), namingPreset: spec?.recommendedPreset ?? "essential" });
  };

  const chooseKind = (docKind: DocKind) => {
    // A new type brings its own defaults (Brief: one version, no pricing; Proposal: three priced versions).
    setSetup((s) => ({ ...defaultSetupFor(docKind), namingPreset: presetTouched ? s.namingPreset : (spec?.recommendedPreset ?? "essential") }));
    if (!titleEdited) setTitle(defaultTitle(projectName, docKind));
  };

  const create = async () => {
    const r = await run(
      createProposalAction,
      {
        projectId,
        specDocumentId: specId,
        title,
        docKind: setup.docKind,
        versionsMode: setup.versionsMode,
        versionCount: setup.versionsMode === "multiple" ? (setup.versionCount as 2 | 3) : undefined,
        includePricing: setup.includePricing,
        namingPreset: setup.versionsMode === "single" ? "outcome" : setup.namingPreset,
      },
      { success: (d) => `Created ${d.reference}`, refresh: false },
    );
    if (r.ok) {
      setOpen(false);
      router.push(`/projects/${projectId}/proposals/${r.data.id}/scope`);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <form
          className="min-w-0"
          onSubmit={(e) => {
            e.preventDefault();
            if (step === 1) setStep(2);
            else void create();
          }}
        >
          <DialogHeader>
            <DialogTitle>Create client document</DialogTitle>
            <DialogDescription>
              Step {step} of 2. {step === 1 ? "What you are writing, and which agreed specification it is built on." : "How the scope is split, how versions are named, and whether client copies carry prices."}
            </DialogDescription>
          </DialogHeader>

          <div className="my-5 space-y-5">
            <h3 ref={stepHeading} tabIndex={-1} className="sr-only">
              {step === 1 ? "Document" : "Setup"}
            </h3>
            {step === 1 ? (
              <>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="cd-spec">Specification</Label>
                  <Select value={specId} onValueChange={setSpecId}>
                    <SelectTrigger id="cd-spec" className="w-full min-w-0 overflow-hidden">
                      {/* The trigger shows the title only (it may be long); the list shows baseline and size too. */}
                      <SelectValue placeholder="Choose an agreed specification">
                        {spec ? <span className="block truncate">{spec.title}</span> : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="max-w-[calc(100vw-2rem)]">
                      {specs.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          <span className="truncate">
                            {s.title} · {s.baselineLabel} · {s.requirementCount} requirements
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {spec && (
                    <p className="text-cell text-ink-muted">
                      {spec.baselineLabel} · {spec.requirementCount} requirements
                    </p>
                  )}
                  {fieldError("specDocumentId") && <p className="text-cell text-bad">{fieldError("specDocumentId")}</p>}
                </div>
                <DocKindField value={setup.docKind} onChange={chooseKind} />
                <div className="space-y-1.5">
                  <Label htmlFor="cd-title">Title</Label>
                  <Input
                    id="cd-title"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setTitleEdited(true);
                    }}
                    maxLength={200}
                    required
                  />
                </div>
              </>
            ) : (
              <>
                <VersionsField mode={setup.versionsMode} count={setup.versionCount} onChange={(versionsMode, versionCount) => setSetup((s) => ({ ...s, versionsMode, versionCount }))} />
                {setup.versionsMode === "multiple" ? (
                  <NamingField
                    exclude={["custom"]}
                    preset={setup.namingPreset}
                    count={setup.versionCount}
                    recommended={spec?.recommendedPreset}
                    onChange={(namingPreset) => {
                      setPresetTouched(true);
                      setSetup((s) => ({ ...s, namingPreset }));
                    }}
                    previewNote={
                      setup.namingPreset === "outcome"
                        ? "AI names each version from its scope when the document is created, then improves the names in the background. You can change them."
                        : "Names are suggestions: type your own for any version on the Versions & setup tab after creating."
                    }
                  />
                ) : (
                  <p className="rounded-lg border px-3 py-2.5 text-cell leading-relaxed text-ink-muted">
                    The engine names the single version from its scope, for example Full platform. Rename it any time on the Versions &amp; setup tab.
                  </p>
                )}
                <PricingField value={setup.includePricing} onChange={(includePricing) => setSetup((s) => ({ ...s, includePricing }))} />
              </>
            )}
          </div>

          <DialogFooter className="min-w-0 flex-wrap items-center gap-3 sm:justify-between">
            <SetupBadges setup={setup} className="mr-auto" />
            <div className="flex flex-wrap justify-end gap-2">
              {step === 1 ? (
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
              ) : (
                <Button type="button" variant="outline" onClick={() => setStep(1)} disabled={pending}>
                  Back
                </Button>
              )}
              <Button type="submit" variant="node" disabled={pending || !specId || !title.trim()}>
                {step === 1 ? "Next" : `Create ${setup.docKind === "brief" ? "brief" : "proposal"}`}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** @deprecated The create dialog is now `CreateClientDocumentDialog`. */
export const CreateProposalDialog = CreateClientDocumentDialog;
