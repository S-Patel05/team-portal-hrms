"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import type { Role } from "@/platform/authz/permissions";
import { saveTourProgressAction } from "../actions";
import { applyPersist, nextTourAfter, normaliseProgress, pageTourFor, reduceTour, resumeIndex, shouldOfferWelcome, stepsFor, suggestedTour, type PersistIntent, type TourCommand } from "../state";
import { TOUR_EVENT, TOUR_PARAM, tourStore, useTourSnapshot, type TourRequest } from "../store";
import { tourById, TOURS } from "../tours";
import type { TourAudience, TourDef, TourProgressMap } from "../types";
import { TourOffer } from "./tour-offer";
import { TourOverlay } from "./tour-overlay";

/**
 * The tour runtime, mounted once by the app shell (beside Help). It:
 *  - seeds the shared store with the person's saved progress (per user, from `tour_progress`);
 *  - starts a tour on `startTour()` (Help, the command bar, empty states) or `?tour=<id|start>`;
 *  - opens each step's page, then shows the spotlight and coach mark (TourOverlay);
 *  - pauses (keeping the step) on Esc, the close button, or when the person goes elsewhere;
 *  - offers the first tour once to new people, and each page tour on the first visit to its page,
 *    as a small card that never covers the page or blocks anything.
 * In "view as" sessions tours run but nothing is saved.
 */
export function TourRoot({
  role,
  permissions,
  initialProgress,
  readOnly,
  firstName,
}: {
  role: Role;
  permissions: string[];
  initialProgress: TourProgressMap;
  readOnly: boolean;
  firstName: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const snap = useTourSnapshot();
  const audience: TourAudience = useMemo(() => ({ role, permissions }), [role, permissions]);
  // Pages the tour itself opened: arriving there is not "the person went elsewhere".
  const tourNav = useRef<string | null>(null);
  const [offerHidden, setOfferHidden] = useState<Set<string>>(() => new Set());

  // Seed once. A tour left "active" by a reload counts as paused (it resumes from Help or the pill).
  useEffect(() => {
    const progress = normaliseProgress(initialProgress);
    for (const [id, e] of Object.entries(progress)) if (e.status === "active") progress[id] = { ...e, status: "paused" };
    tourStore.set({ ready: true, audience, progress, readOnly, run: null, welcomeHeld: tourStore.get().welcomeHeld });
    // Tells "Take the tour" buttons elsewhere (the welcome steps) that a tour is here to start.
    document.documentElement.setAttribute("data-kw-tour", "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed on mount only; later changes flow through the store
  }, []);

  const persist = useCallback(
    (p: PersistIntent | null) => {
      if (!p) return;
      tourStore.set({ progress: applyPersist(tourStore.get().progress, p) });
      if (readOnly) return;
      void saveTourProgressAction(p).catch(() => undefined);
    },
    [readOnly],
  );

  const dispatch = useCallback(
    (cmd: TourCommand) => {
      const { run, persist: p } = reduceTour(tourStore.get().run, cmd);
      tourStore.set({ run });
      persist(p);
    },
    [persist],
  );

  const start = useCallback(
    (req: TourRequest) => {
      const progress = tourStore.get().progress;
      const tour: TourDef | null | undefined = !req.id || req.id === "start" ? suggestedTour(TOURS, audience, progress) : tourById(req.id);
      const steps = tour ? stepsFor(tour, audience) : [];
      if (!tour || !steps.length) {
        // A link or a stale command-bar entry for a tour that is not for this person: say so.
        toast("That tour is not for your role", { description: "Open Help to see the tours you can take." });
        return;
      }
      const index = req.step ?? resumeIndex(progress[tour.id], steps.length);
      dispatch({ type: "start", tourId: tour.id, total: steps.length, index });
    },
    [audience, dispatch],
  );

  // startTour() from anywhere.
  useEffect(() => {
    const on = (e: Event) => start((e as CustomEvent<TourRequest>).detail ?? {});
    window.addEventListener(TOUR_EVENT, on);
    return () => window.removeEventListener(TOUR_EVENT, on);
  }, [start]);

  // ?tour=start or ?tour=<id> on any page: start it, then drop the parameter from the address.
  const requested = params.get(TOUR_PARAM);
  useEffect(() => {
    if (!requested || !snap.ready) return;
    start({ id: requested });
    const rest = new URLSearchParams(params.toString());
    rest.delete(TOUR_PARAM);
    const qs = rest.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}${window.location.hash}`, { scroll: false });
  }, [requested, snap.ready, start, params, pathname, router]);

  const run = snap.run;
  const tour = run ? tourById(run.tourId) : undefined;
  const steps = useMemo(() => (tour ? stepsFor(tour, audience) : []), [tour, audience]);
  const step = run ? steps[run.index] : undefined;

  // Open the step's page when it has one.
  useEffect(() => {
    if (!step?.path || step.path === pathname) return;
    tourNav.current = step.path;
    router.push(step.path, { scroll: true });
  }, [step, pathname, router]);

  // The person went somewhere else on their own: keep the place and get out of the way.
  const lastPath = useRef(pathname);
  useEffect(() => {
    const prev = lastPath.current;
    lastPath.current = pathname;
    if (prev === pathname || !run || !tour) return;
    if (tourNav.current === pathname) {
      tourNav.current = null;
      return;
    }
    if (tour.kind === "page" || (step?.path && step.path !== pathname)) dispatch({ type: "exit" });
  }, [pathname, run, tour, step, dispatch]);

  // The welcome offer waits a moment on Home: the welcome card streams in after the shell and, while
  // it is there, it owns "Take the tour" (useHoldWelcomeOffer). Without the wait the offer would flash.
  const [settledOn, setSettledOn] = useState<string | null>(null);
  useEffect(() => {
    if (pathname !== "/dashboard") return;
    const t = window.setTimeout(() => setSettledOn(pathname), 1500);
    return () => window.clearTimeout(t);
  }, [pathname]);

  // Offers: the first app tour for new people (Home only, so it greets them), else this page's tour.
  const offer: { tour: TourDef; kind: "welcome" | "page" } | null = useMemo(() => {
    if (!snap.ready || run || readOnly) return null;
    if (pathname === "/dashboard") {
      const w = shouldOfferWelcome(TOURS, audience, snap.progress);
      if (w && !offerHidden.has(w.id)) return settledOn === pathname && snap.welcomeHeld === 0 ? { tour: w, kind: "welcome" } : null;
    }
    const p = pageTourFor(TOURS, pathname, audience, snap.progress);
    return p && !offerHidden.has(p.id) ? { tour: p, kind: "page" } : null;
  }, [snap.ready, snap.progress, snap.welcomeHeld, settledOn, run, readOnly, pathname, audience, offerHidden]);

  // A tour stopped part-way in this session: a quiet "Resume" pill.
  const [pausedHere, setPausedHere] = useState<string | null>(null);
  const prevRun = useRef(run);
  useEffect(() => {
    const before = prevRun.current;
    prevRun.current = run;
    if (before && !run) {
      const entry = tourStore.get().progress[before.tourId];
      setPausedHere(entry?.status === "paused" ? before.tourId : null);
    }
    if (run) setPausedHere(null);
  }, [run]);

  const next = tour ? nextTourAfter(TOURS, tour.id, audience, snap.progress) : null;
  const pausedTour = pausedHere ? tourById(pausedHere) : undefined;
  const pausedEntry = pausedHere ? snap.progress[pausedHere] : undefined;

  return (
    <>
      {run && tour && step && (
        <TourOverlay
          key={`${tour.id}:${run.index}`}
          tour={tour}
          step={step}
          index={run.index}
          total={steps.length}
          waitForPage={!!step.path && step.path !== pathname}
          nextTour={tour.kind === "app" ? next : null}
          onNext={() => dispatch({ type: "next" })}
          onBack={() => dispatch({ type: "back" })}
          onExit={() => dispatch({ type: "exit" })}
          onStartNext={(id) => {
            dispatch({ type: "next" });
            start({ id, step: 0 });
          }}
        />
      )}
      {!run && offer && (
        <TourOffer
          tour={offer.tour}
          steps={stepsFor(offer.tour, audience).length}
          welcome={offer.kind === "welcome"}
          firstName={firstName}
          onStart={() => start({ id: offer.tour.id, step: 0 })}
          onLater={() => {
            setOfferHidden((s) => new Set(s).add(offer.tour.id));
            dispatch({ type: "dismiss", tourId: offer.tour.id });
          }}
        />
      )}
      {!run && !offer && pausedTour && pausedEntry && (
        <TourOffer
          tour={pausedTour}
          steps={stepsFor(pausedTour, audience).length}
          resumeAt={pausedEntry.step}
          firstName={firstName}
          onStart={() => start({ id: pausedTour.id })}
          onLater={() => setPausedHere(null)}
        />
      )}
    </>
  );
}
