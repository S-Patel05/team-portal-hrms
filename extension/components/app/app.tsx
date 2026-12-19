import { useEffect, useRef } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { meItem, settingsItem } from "@/lib/storage";
import { queryClient, useConnectionState, useStorageItem } from "../hooks";
import { useTheme } from "../theme";
import { ToastProvider } from "../ui/toast";
import { ConnectScreen } from "./connect-screen";
import { Shell, type Surface } from "./shell";

/** The side panel and the toolbar popup render this same app; only the frame differs. */
export function App({ surface }: { surface: Surface }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Gate surface={surface} />
      </ToastProvider>
    </QueryClientProvider>
  );
}

function Gate({ surface }: { surface: Surface }) {
  const state = useConnectionState();
  const settings = useStorageItem(settingsItem);
  const me = useStorageItem(meItem);
  useTheme(settings.value.theme ?? "portal", me.value?.theme);

  // A different connection (or none): never show the previous person's data. The first settled
  // state (loading -> connected, on every page load) is not a change. Clearing then destroyed the
  // Shell's first queries mid-flight: TanStack cancels them silently and nothing refetched, so a
  // freshly opened side panel sat on the skeleton until the next interval (~60 s).
  const grant = state.status === "connected" ? state.connection.grantId : null;
  const lastGrant = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (state.status === "loading") return;
    if (lastGrant.current !== undefined && lastGrant.current !== grant) queryClient.clear();
    lastGrant.current = grant;
  }, [grant, state.status]);

  if (state.status === "loading") return null;
  if (state.status === "connected") return <Shell key={state.connection.grantId} surface={surface} connection={state.connection} />;
  return <ConnectScreen state={state} />;
}
