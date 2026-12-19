"use client";

import { Component, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ErrorState } from "@/components/shell/error-state";
import type { DashboardWidget } from "@/platform/dashboard";

/**
 * Isolates a failing widget so one module cannot break the whole dashboard (DIRECTION.md §8):
 * the slab keeps its place, names the problem, says what still works, and offers Try again
 * (a route refresh that re-renders the widget, not a page reload).
 */
export class ErrorBoundaryCard extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return <WidgetError title={this.props.title} onReset={() => this.setState({ failed: false })} />;
    }
    return this.props.children;
  }
}

function WidgetError({ title, onReset }: { title: string; onReset: () => void }) {
  const router = useRouter();
  const [, start] = useTransition();
  return (
    <ErrorState
      compact
      title={`Couldn’t load ${title.toLowerCase()}`}
      description="This module didn’t answer in time. The rest of your day is unaffected."
      onRetry={() =>
        start(() => {
          router.refresh();
          onReset();
        })
      }
    />
  );
}

const ROWS: Record<DashboardWidget["size"], number> = { sm: 3, md: 4, lg: 5, full: 5 };

/** Loading specimen: the slab keeps its head and breathes placeholder bars at the final row height. */
export function WidgetLoading({ title, size }: { title: string; size: DashboardWidget["size"] }) {
  return (
    <section className="slab" aria-busy="true" aria-live="polite" aria-label={`Loading ${title.toLowerCase()}`}>
      <div className="slab__head">
        <h2 className="kw-sub flex-1 text-ink">{title}</h2>
        <span className="text-cell text-ink-muted">Loading</span>
      </div>
      <div className="slab__body">
        <div className="ledger" aria-hidden>
          {Array.from({ length: ROWS[size] }).map((_, i) => (
            <div key={i} className="ledger-row">
              <span className="kw-bar" style={{ width: `${44 + ((i * 17) % 30)}%` }} />
              <span className="kw-bar w-14" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
