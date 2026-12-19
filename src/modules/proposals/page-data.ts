import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { isAppError } from "@/platform/errors";
import type { Actor } from "@/platform/authz/actor";
import { getProposal } from "./service";

/** Request-deduplicated proposal load for the proposal layout and its pages; 404 on no access. */
export const loadProposal = cache(async (actor: Actor, proposalId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) notFound();
  return orNotFound(getProposal(actor, proposalId));
});

/** Turn NOT_FOUND / FORBIDDEN from a proposal or pricing service call into a 404. */
export async function orNotFound<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (err) {
    if (isAppError(err) && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }
}
