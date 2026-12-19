import type { Actor } from "@/platform/authz/actor";
import { standfirstFor, type StandfirstView } from "../service";

/**
 * The live-state standfirst (DIRECTION.md §12): streamed under the greeting so the masthead
 * paints at once and the sentence settles in when the modules have answered.
 */
export async function Standfirst({ actor, view }: { actor: Actor; view: StandfirstView }) {
  return <>{await standfirstFor(actor, view)}</>;
}

/** Placeholder at the standfirst's final line height: loading never shifts the masthead. */
export function StandfirstSkeleton() {
  return <span className="kw-bar mt-1.5 inline-block h-3 w-[34rem] max-w-full align-middle" aria-hidden />;
}
