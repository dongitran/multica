import type { DependencyGraph, DependencyNode } from "@multica/core/api/dependency-graph";

export function node(identifier: string, over: Partial<DependencyNode> = {}): DependencyNode {
  return {
    id: identifier,
    identifier,
    title: `Task ${identifier}`,
    status: "todo",
    priority: "none",
    assignee_type: null,
    assignee_id: null,
    project_id: null,
    parent_issue_id: null,
    stage: null,
    closed: false,
    hidden_blocker_count: 0,
    ...over,
  };
}

/** `waits("B", "A")` reads "B waits for A". */
export const waits = (issue: string, blocker: string) => ({
  issue_id: issue,
  blocker_issue_id: blocker,
  via: "manual",
});

/**
 * MUL-1 (done) → MUL-2 → MUL-3 → MUL-4, with the implied MUL-2 → MUL-4, plus
 * the separate finished chain MUL-8 → MUL-9.
 */
export const sampleGraph: DependencyGraph = {
  nodes: [
    node("MUL-1", { status: "done", closed: true }),
    node("MUL-2", { status: "in_progress" }),
    node("MUL-3"),
    node("MUL-4"),
    node("MUL-8", { status: "done", closed: true }),
    node("MUL-9", { status: "done", closed: true }),
  ],
  edges: [
    waits("MUL-2", "MUL-1"),
    waits("MUL-3", "MUL-2"),
    waits("MUL-4", "MUL-3"),
    waits("MUL-4", "MUL-2"),
    waits("MUL-9", "MUL-8"),
  ],
  truncated: false,
};
