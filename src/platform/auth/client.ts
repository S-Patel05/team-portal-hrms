"use client";

import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();

export async function signInWithGoogle(callbackURL = "/dashboard") {
  return authClient.signIn.social({ provider: "google", callbackURL, errorCallbackURL: "/sign-in/denied" });
}

export async function signOut() {
  await authClient.signOut();
  // Full reload on purpose: the session/actor changed, so every cached RSC payload is stale.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/sign-in");
}
