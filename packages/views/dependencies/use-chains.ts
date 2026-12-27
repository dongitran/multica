import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { workspaceWorkingAgentsOptions } from "@multica/core/agents";
import { dependencyGraphOptions, useDependencyGraphRealtime } from "@multica/core/issues/dependency-graph";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { buildChains, type Chain } from "./model";

const NONE: Chain[] = [];

/** The workspace's chains, with the tasks agents are working on right now. */
export function useChains(wsId: string, includeClosed: boolean) {
  useDependencyGraphRealtime(wsId);
  // Switching the toggle keeps the drawn chains until the other set arrives.
  const graph = useQuery({ ...dependencyGraphOptions(wsId, includeClosed), placeholderData: keepPreviousData });
  const working = useQuery(workspaceWorkingAgentsOptions(wsId, "issue"));
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const chains = useMemo(() => {
    if (!graph.data) return NONE;
    const running = new Set((working.data ?? []).flatMap((agent) => agent.issue_ids));
    return buildChains(graph.data, running, { categoryOf, isParked });
  }, [graph.data, working.data, categoryOf, isParked]);
  return {
    chains,
    // Until the set with finished tasks arrives, the drawn one is still without.
    includesClosed: includeClosed && !graph.isPlaceholderData,
    truncated: graph.data?.truncated ?? false,
    isPending: graph.isPending,
    isError: graph.isError && !graph.data,
    retry: () => void graph.refetch(),
  };
}
