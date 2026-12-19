import { notFound } from "next/navigation";

/**
 * Unknown project sub-paths. Every project section (overview, sources, chat, runs,
 * connectors, elicitation, blueprint, specs, proposals, exports) has its own route, which
 * takes precedence over this catch-all; anything else is a 404 inside the project layout
 * (which has already checked project access).
 */
export const metadata = { title: "Not found" };

export default function UnknownProjectSection(): never {
  notFound();
}
