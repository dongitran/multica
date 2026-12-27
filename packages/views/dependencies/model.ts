import type {
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
} from "@multica/core/api/dependency-graph";
import type { IssueStatusCategory } from "@multica/core/types";

/** What a task is waiting on, as the page shows it. */
export type TaskState = "done" | "running" | "waiting" | "ready" | "open";

export interface DiagramTask {
  node: DependencyNode;
  state: TaskState;
  /** Unfinished blockers, including ones the viewer cannot see. */
  openBlockerCount: number;
}

export interface DiagramCounts {
  total: number;
  done: number;
  running: number;
  waiting: number;
  ready: number;
}

/** Every task that waits or is waited for, and the waits between them. */
export interface Diagram {
  tasks: DiagramTask[];
  edges: DependencyEdge[];
  /** `edges` without the ones a longer path already implies. */
  drawnEdges: DependencyEdge[];
  counts: DiagramCounts;
}

export interface StatusLookup {
  categoryOf: (status: string) => IssueStatusCategory;
  isParked: (status: string) => boolean;
}

type Adjacency = Map<string, string[]>;

function append<T>(groups: Map<string, T[]>, key: string, value: T): void {
  const group = groups.get(key);
  if (group) group.push(value);
  else groups.set(key, [value]);
}

/** blocker id → ids of the tasks waiting for it. */
export function dependentsOf(edges: readonly DependencyEdge[]): Adjacency {
  const out: Adjacency = new Map();
  for (const edge of edges) append(out, edge.blocker_issue_id, edge.issue_id);
  return out;
}

/** waiting task id → ids of its blockers. */
export function blockersOf(edges: readonly DependencyEdge[]): Adjacency {
  const out: Adjacency = new Map();
  for (const edge of edges) append(out, edge.issue_id, edge.blocker_issue_id);
  return out;
}

/** Every task reachable from `start`, not counting `start`. Survives cycles. */
export function reachableFrom(adjacency: Adjacency, start: string): Set<string> {
  const seen = new Set<string>();
  const stack = [...(adjacency.get(start) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (seen.has(id) || id === start) continue;
    seen.add(id);
    stack.push(...(adjacency.get(id) ?? []));
  }
  return seen;
}

/** Drops A→C when A→B→…→C exists: the picture stays a readable tree. */
export function reduceEdges(edges: readonly DependencyEdge[]): DependencyEdge[] {
  const dependents = dependentsOf(edges);
  const reachable = new Map<string, Set<string>>();
  const reach = (id: string) => {
    let cached = reachable.get(id);
    if (!cached) {
      cached = reachableFrom(dependents, id);
      reachable.set(id, cached);
    }
    return cached;
  };
  return edges.filter((edge) => {
    const siblings = dependents.get(edge.blocker_issue_id) ?? [];
    return !siblings.some(
      (other) => other !== edge.issue_id && reach(other).has(edge.issue_id),
    );
  });
}

export function taskState(
  node: DependencyNode,
  openBlockerCount: number,
  running: boolean,
  statuses: StatusLookup,
): TaskState {
  if (node.closed) return "done";
  if (running) return "running";
  if (openBlockerCount > 0) return "waiting";
  const startsNext =
    statuses.categoryOf(node.status) === "unstarted" && !statuses.isParked(node.status);
  return startsNext ? "ready" : "open";
}

function toTasks(
  nodes: DependencyNode[],
  edges: DependencyEdge[],
  runningIds: ReadonlySet<string>,
  statuses: StatusLookup,
): DiagramTask[] {
  const open = new Map(nodes.map((node) => [node.id, node.hidden_blocker_count]));
  const closed = new Set(nodes.filter((node) => node.closed).map((node) => node.id));
  for (const edge of edges) {
    if (!closed.has(edge.blocker_issue_id)) {
      open.set(edge.issue_id, (open.get(edge.issue_id) ?? 0) + 1);
    }
  }
  return nodes.map((node) => {
    const openBlockerCount = open.get(node.id) ?? 0;
    const state = taskState(node, openBlockerCount, runningIds.has(node.id), statuses);
    return { node, state, openBlockerCount };
  });
}

function assemble(tasks: DiagramTask[], edges: DependencyEdge[]): Diagram {
  const count = (state: TaskState) => tasks.filter((task) => task.state === state).length;
  return {
    tasks,
    edges,
    drawnEdges: reduceEdges(edges),
    counts: {
      total: tasks.length,
      done: count("done"),
      running: count("running"),
      waiting: count("waiting"),
      ready: count("ready"),
    },
  };
}

const byIdentifier = new Intl.Collator(undefined, { numeric: true }).compare;

export function buildDiagram(
  graph: DependencyGraph,
  runningIds: ReadonlySet<string>,
  statuses: StatusLookup,
): Diagram {
  const known = new Set(graph.nodes.map((node) => node.id));
  const edges = graph.edges.filter((edge) => known.has(edge.issue_id) && known.has(edge.blocker_issue_id));
  const nodes = [...graph.nodes].sort((a, b) => byIdentifier(a.identifier, b.identifier));
  return assemble(toTasks(nodes, edges, runningIds, statuses), edges);
}

/**
 * The diagram with its finished tasks and their waits left out. A task whose
 * blockers have all finished stays, at the top.
 */
export function withoutFinished(diagram: Diagram): Diagram {
  const tasks = diagram.tasks.filter((task) => task.state !== "done");
  const open = new Set(tasks.map((task) => task.node.id));
  return assemble(tasks, diagram.edges.filter((edge) => open.has(edge.issue_id) && open.has(edge.blocker_issue_id)));
}
