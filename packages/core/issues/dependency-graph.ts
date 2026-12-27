import { useCallback, useEffect, useRef } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWSEvent } from "../realtime/hooks";
import { issueKeys } from "./queries";

/** Under `issueKeys.all`, so blocker writes and reconnects refresh it too. */
export const dependencyGraphKey = (wsId: string) =>
  [...issueKeys.all(wsId), "dependency-graph"] as const;

/** Without `includeClosed` the server leaves finished issues' waits out. */
export function dependencyGraphOptions(wsId: string, includeClosed: boolean) {
  return queryOptions({
    queryKey: [...dependencyGraphKey(wsId), includeClosed],
    queryFn: ({ signal }) => api.getIssueDependencyGraph({ includeClosed, signal }),
    // No realtime patch keeps this list current while the page is closed.
    staleTime: 0,
    refetchOnMount: "always",
  });
}

/** Agents update issues in bursts; one refetch answers a burst. */
export const DEPENDENCY_REFRESH_DELAY_MS = 400;

/** Refetches the open graph after issues change. Mount with the page. */
export function useDependencyGraphRealtime(wsId: string) {
  const qc = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refresh = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void qc.invalidateQueries({ queryKey: dependencyGraphKey(wsId) });
    }, DEPENDENCY_REFRESH_DELAY_MS);
  }, [qc, wsId]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  useWSEvent("issue:created", refresh);
  useWSEvent("issue:updated", refresh);
  useWSEvent("issue:deleted", refresh);
}
