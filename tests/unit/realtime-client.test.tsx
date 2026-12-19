// @vitest-environment jsdom
/**
 * Browser side of NOTIF-01/05: the shared EventSource delivers events to subscribers, reports
 * its state on <html data-realtime>, falls back to polling when the stream drops, reconnects
 * with backoff after the browser gives up, and resyncs (runs the pollers once) after an outage.
 * `matchesLive` is the filter behind `useLiveList`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = FakeEventSource.CONNECTING;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, ((e: MessageEvent) => void)[]>();
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  emit(type: string, data: unknown) {
    this.readyState = FakeEventSource.OPEN;
    this.listeners.get(type)?.forEach((fn) => fn(new MessageEvent(type, { data: JSON.stringify(data) })));
  }
  fail(closed: boolean) {
    this.readyState = closed ? FakeEventSource.CLOSED : FakeEventSource.CONNECTING;
    this.onerror?.();
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount() {
  const { useRealtime } = await import("@/platform/realtime/client");
  const seen: unknown[] = [];
  const polls = { n: 0 };
  function Probe() {
    useRealtime(
      (e) => e.channel === "employee:me",
      (e) => seen.push(e.data),
      () => {
        polls.n += 1;
      },
    );
    return null;
  }
  render(<Probe />);
  return { seen, polls };
}

describe("realtime client", () => {
  it("opens one stream, goes live on ready and delivers matching events only", async () => {
    const { seen } = await mount();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0]!.url).toBe("/api/realtime");
    const es = FakeEventSource.instances[0]!;
    act(() => es.emit("ready", { live: true }));
    expect(document.documentElement.dataset.realtime).toBe("live");
    act(() => es.emit("message", { channel: "employee:me", data: { type: "notification.created", id: "n1" } }));
    act(() => es.emit("message", { channel: "employee:other", data: { type: "notification.created", id: "n2" } }));
    expect(seen).toEqual([{ type: "notification.created", id: "n1" }]);
  });

  it("polls while the stream is down, reconnects with backoff and resyncs once back", async () => {
    const { polls } = await mount();
    const first = FakeEventSource.instances[0]!;
    act(() => first.emit("ready", { live: true }));
    act(() => first.fail(true)); // server refused (e.g. restart): the browser won't retry a CLOSED source
    expect(document.documentElement.dataset.realtime).toBe("polling");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(polls.n).toBeGreaterThanOrEqual(1);
    expect(FakeEventSource.instances.length).toBeGreaterThanOrEqual(2);
    const second = FakeEventSource.instances.at(-1)!;
    const before = polls.n;
    act(() => second.emit("ready", { live: true }));
    expect(document.documentElement.dataset.realtime).toBe("live");
    expect(polls.n).toBe(before + 1); // one catch-up run for events missed during the outage
  });
});

describe("matchesLive (useLiveList filter)", () => {
  it("matches channel, then type and id when given", async () => {
    const { matchesLive } = await import("@/platform/realtime/live");
    const e = { channel: "tasks", data: { type: "task.changed", id: "t1" } };
    expect(matchesLive(e, ["tasks"], {})).toBe(true);
    expect(matchesLive(e, ["approvals"], {})).toBe(false);
    expect(matchesLive(e, ["tasks"], { types: ["task.deleted"] })).toBe(false);
    expect(matchesLive(e, ["tasks"], { ids: ["t2"] })).toBe(false);
    expect(matchesLive(e, ["org", "tasks"], { types: ["task.changed"], ids: ["t1"] })).toBe(true);
  });
});
