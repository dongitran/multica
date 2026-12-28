import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { workspaceWorkingAgentsOptions } from "@multica/core/agents";
import { dependencyGraphOptions, useDependencyGraphRealtime } from "@multica/core/issues/dependency-graph";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { buildDiagram } from "./model";

/** The workspace's waits, with the tasks agents are working on right now. */
export function useDiagram(wsId: string, includeClosed: boolean) {
  useDependencyGraphRealtime(wsId);
  const working = useQuery(workspaceWorkingAgentsOptions(wsId, "issue"));
  // Sorted, so that the same set of issues is the same query.
  const workingIds = useMemo(
    () => [...new Set((working.data ?? []).flatMap((agent) => agent.issue_ids))].sort(),
    [working.data],
  );
  const graph = useQuery({
    ...dependencyGraphOptions(wsId, includeClosed, workingIds),
    // Waiting for the working issues first spares drawing the diagram twice.
    enabled: !working.isPending,
    // The drawn diagram stays while the toggle or the working issues load another.
    placeholderData: keepPreviousData,
  });
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const diagram = useMemo(() => {
    if (!graph.data) return null;
    return buildDiagram(graph.data, new Set(workingIds), { categoryOf, isParked });
  }, [graph.data, workingIds, categoryOf, isParked]);
  return {
    diagram,
    // Until the set with finished tasks arrives, the drawn one is still without.
    includesClosed: includeClosed && (graph.data?.includesClosed ?? false),
    truncated: graph.data?.truncated ?? false,
    isPending: graph.isPending,
    isError: graph.isError && !graph.data,
    retry: () => void graph.refetch(),
  };
}
