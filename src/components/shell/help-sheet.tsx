"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookOpen, Compass, Keyboard, LifeBuoy, Signpost } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { visibleNav } from "@/config/nav";
import type { Role } from "@/platform/authz/permissions";
import { cn } from "@/lib/utils";
import { AREA_GLYPH } from "./area";
import { GettingStartedCard } from "./getting-started-card";
import { gettingStartedFor, type GettingStartedState } from "./getting-started";
import { HELP_EVENT, type HelpSection } from "./help-events";
import { openShortcuts } from "./shortcuts-dialog";
import { useFinePointer } from "./use-media";
import { TourHelpSection } from "@/modules/tour/components/tour-help";

/** Plain definitions of the words people meet every day (DIRECTION-V3 §10, §11.2). Two sentences or fewer. */
const GLOSSARY: { term: string; meaning: string }[] = [
  { term: "Inbox", meaning: "Everything that needs you or tells you something. Needs you holds what only you can do." },
  { term: "Clock in and Clock out", meaning: "Tells the portal when your workday starts and ends. Breaks pause your worked time." },
  { term: "End-of-day report", meaning: "A short note at the end of your shift: what you did, what is still in progress, and anything blocking you. It goes to your lead." },
  { term: "Leave balance", meaning: "How many days of each type of leave you can still take this year." },
  { term: "Salary slip", meaning: "The record of one month's pay: your take-home pay and what reached your bank." },
  { term: "Take-home pay", meaning: "The pay you receive after deductions." },
  { term: "Work name and legal name", meaning: "Your work name is used everywhere in the portal. Your legal name is only used on salary slips and contracts." },
  { term: "Delegation", meaning: "Choosing a colleague to decide requests for you while you are away." },
];

function Block({ id, icon: Icon, title, children }: { id: string; icon: typeof BookOpen; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-4 border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h2 id={`${id}-title`} className="mb-3 flex items-center gap-2.5 kw-sub text-ink">
        <span aria-hidden className="grid size-8 place-items-center rounded-[10px] bg-a-slate-tile text-a-slate">
          <Icon className="size-4" />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Help (DIRECTION-V3 §11.2): in the same place on every page (avatar menu on desktop, the Menu sheet on
 * phones; WCAG 3.2.6). Getting started, a map of every page this person can open with one line on
 * what it is for, the words we use, keyboard shortcuts on keyboard devices, and who to ask.
 */
export function HelpSheet({ role, permissions, gsState }: { role: Role; permissions: string[]; gsState: GettingStartedState | null }) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<HelpSection>("start");
  const keyboard = useFinePointer();
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      setSection((e as CustomEvent<HelpSection>).detail ?? "start");
      setOpen(true);
    };
    window.addEventListener(HELP_EVENT, onOpen);
    return () => window.removeEventListener(HELP_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open || section === "start") return;
    const t = window.setTimeout(() => body.current?.querySelector(`#help-${section}`)?.scrollIntoView({ block: "start" }), 60);
    return () => window.clearTimeout(t);
  }, [open, section]);

  const nav = visibleNav(permissions);
  const items = gettingStartedFor(role, permissions, keyboard);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="right" className="gap-0">
        <SheetHeader className="border-b border-line pb-4">
          <SheetTitle>Help</SheetTitle>
          <SheetDescription>Answers in plain words. Nothing here changes your data.</SheetDescription>
        </SheetHeader>
        <div ref={body} className="flex-1 overflow-y-auto px-6 py-5">
          <div className="flex flex-col gap-6">
            <section id="help-getting-started" className="scroll-mt-4">
              <GettingStartedCard items={items} initial={gsState} variant="sheet" />
            </section>

            <Block id="help-tours" icon={Compass} title="Take the tour">
              <TourHelpSection onStart={() => setOpen(false)} />
            </Block>

            <Block id="help-find" icon={Signpost} title="Where things are">
              <p className="mb-3 text-ui font-normal text-ink-2">Every page you can open, and what it is for.</p>
              <div className="flex flex-col gap-4">
                {nav.map((group) => (
                  <div key={group.id}>
                    {group.title && <h3 className="mb-1.5 text-label text-ink-2">{group.title}</h3>}
                    <ul className="flex flex-col">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <li key={item.href}>
                            <Link
                              href={item.href}
                              onClick={() => setOpen(false)}
                              className="kw-control flex min-h-12 items-start gap-3 rounded-[var(--r-control)] px-2 py-2 transition-colors duration-(--dur-hover) fine:hover:bg-raised"
                            >
                              <Icon aria-hidden className={cn("mt-0.5 size-5 shrink-0", AREA_GLYPH[item.hue])} />
                              <span className="min-w-0">
                                <span className="block text-ui font-semibold text-ink">{item.title}</span>
                                <span className="block text-ui font-normal text-ink-2">{item.description}</span>
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </Block>

            <Block id="help-glossary" icon={BookOpen} title="Words we use">
              <dl className="flex flex-col gap-3">
                {GLOSSARY.map((g) => (
                  <div key={g.term}>
                    <dt className="text-ui font-semibold text-ink">{g.term}</dt>
                    <dd className="mt-0.5 text-ui font-normal text-ink-2">{g.meaning}</dd>
                  </div>
                ))}
              </dl>
            </Block>

            {keyboard && (
              <Block id="help-shortcuts" icon={Keyboard} title="Keyboard shortcuts">
                <p className="mb-3 text-ui font-normal text-ink-2">Every shortcut also has a button on the page. Shortcuts never fire while you type.</p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setOpen(false);
                    openShortcuts();
                  }}
                >
                  <Keyboard aria-hidden /> Show keyboard shortcuts
                </Button>
              </Block>
            )}

            <Block id="help-ask" icon={LifeBuoy} title="Still stuck?">
              <p className="text-ui font-normal text-ink-2">Ask your team lead or an admin. They can see what you see and fix access.</p>
              {permissions.includes("people.read") && (
                <Button asChild variant="outline" className="mt-3" onClick={() => setOpen(false)}>
                  <Link href="/directory">Find a colleague</Link>
                </Button>
              )}
            </Block>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
