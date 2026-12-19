"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps a project page current: listens to the project's change feed (SSE) and refreshes
 * the server components when sources, chat, runs or connectors change. Falls back to a
 * slow poll while the stream is unavailable. Renders nothing.
 */
export function ProjectLive({ projectId, types, pollMs = 20_000 }: { projectId: string; types?: string[]; pollMs?: number }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typesKey = types?.join(",") ?? "";

  useEffect(() => {
    const wanted = typesKey ? new Set(typesKey.split(",")) : null;
    const refresh = () => {
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        router.refresh();
      }, 400);
    };
    let poll: ReturnType<typeof setInterval> | null = null;
    const startPoll = () => {
      if (!poll) poll = setInterval(refresh, pollMs);
    };
    const stopPoll = () => {
      if (poll) clearInterval(poll);
      poll = null;
    };
    const es = new EventSource(`/api/engine/projects/${projectId}/events`);
    es.addEventListener("ready", (e) => {
      try {
        const { live } = JSON.parse((e as MessageEvent).data) as { live: boolean };
        if (live) stopPoll();
        else startPoll();
      } catch {
        startPoll();
      }
    });
    es.addEventListener("change", (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as { type: string };
        if (!wanted || wanted.has(data.type)) refresh();
      } catch {
        /* ignore */
      }
    });
    es.onerror = () => startPoll();
    return () => {
      es.close();
      stopPoll();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [projectId, typesKey, pollMs, router]);

  return null;
}
