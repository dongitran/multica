import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { workspaceWorkingAgentsOptions } from "@multica/core/agents";
import { dependencyGraphOptions, useDependencyGraphRealtime } from "@multica/core/issues/dependency-graph";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { buildDiagram } from "./model";

/** The workspace's waits, with the tasks agents are working on right now. */
export function useDiagram(wsId: string, includeClosed: boolean) {
  useDependencyGraphRealtime(wsId);
  // Switching the toggle keeps the drawn diagram until the other set arrives.
  const graph = useQuery({ ...dependencyGraphOptions(wsId, includeClosed), placeholderData: keepPreviousData });
  const working = useQuery(workspaceWorkingAgentsOptions(wsId, "issue"));
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const diagram = useMemo(() => {
    if (!graph.data) return null;
    const running = new Set((working.data ?? []).flatMap((agent) => agent.issue_ids));
    return buildDiagram(graph.data, running, { categoryOf, isParked });
  }, [graph.data, working.data, categoryOf, isParked]);
  return {
    diagram,
    // Until the set with finished tasks arrives, the drawn one is still without.
    includesClosed: includeClosed && !graph.isPlaceholderData,
    truncated: graph.data?.truncated ?? false,
    isPending: graph.isPending,
    isError: graph.isError && !graph.data,
    retry: () => void graph.refetch(),
  };
}
