import type {
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
} from "@multica/core/api/dependency-graph";
import type { IssueStatusCategory } from "@multica/core/types";

/** What a task is waiting on, as the page shows it. */
export type TaskState = "done" | "running" | "waiting" | "ready" | "open";

export interface ChainTask {
  node: DependencyNode;
  state: TaskState;
  /** Unfinished blockers, including ones the viewer cannot see. */
  openBlockerCount: number;
}

export interface ChainCounts {
  total: number;
  done: number;
  running: number;
  waiting: number;
  ready: number;
}

/** Tasks connected through waits, directly or through other tasks. */
export interface Chain {
  id: string;
  tasks: ChainTask[];
  edges: DependencyEdge[];
  /** `edges` without the ones a longer path already implies. */
  drawnEdges: DependencyEdge[];
  /** Identifiers of the tasks that wait for nothing shown here. */
  roots: string[];
  counts: ChainCounts;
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

/** Union-find over the edges; returns a component key per task id. */
function componentKeys(graph: DependencyGraph): Map<string, string> {
  const parent = new Map(graph.nodes.map((node) => [node.id, node.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    parent.set(id, root);
    return root;
  };
  for (const edge of graph.edges) {
    if (parent.has(edge.issue_id) && parent.has(edge.blocker_issue_id)) {
      parent.set(find(edge.issue_id), find(edge.blocker_issue_id));
    }
  }
  return new Map(graph.nodes.map((node) => [node.id, find(node.id)]));
}

function toTasks(
  nodes: DependencyNode[],
  edges: DependencyEdge[],
  runningIds: ReadonlySet<string>,
  statuses: StatusLookup,
): ChainTask[] {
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

function countTasks(tasks: readonly ChainTask[]): ChainCounts {
  const count = (state: TaskState) => tasks.filter((task) => task.state === state).length;
  return {
    total: tasks.length,
    done: count("done"),
    running: count("running"),
    waiting: count("waiting"),
    ready: count("ready"),
  };
}

const byIdentifier = new Intl.Collator(undefined, { numeric: true }).compare;

/** Identifiers of the tasks that wait for no other task in `edges`. */
function rootsOf(tasks: readonly ChainTask[], edges: readonly DependencyEdge[]): string[] {
  const waiting = new Set(edges.map((edge) => edge.issue_id));
  return tasks.filter((task) => !waiting.has(task.node.id)).map((task) => task.node.identifier);
}

function toChain(
  nodes: DependencyNode[],
  edges: DependencyEdge[],
  runningIds: ReadonlySet<string>,
  statuses: StatusLookup,
): Chain {
  const sorted = [...nodes].sort((a, b) => byIdentifier(a.identifier, b.identifier));
  const tasks = toTasks(sorted, edges, runningIds, statuses);
  return {
    id: sorted[0]?.id ?? "",
    tasks,
    edges,
    drawnEdges: reduceEdges(edges),
    roots: rootsOf(tasks, edges),
    counts: countTasks(tasks),
  };
}

/** Chains with work in progress first, then the ones with most left to do. */
function compareChains(a: Chain, b: Chain): number {
  const remaining = (chain: Chain) => chain.counts.total - chain.counts.done;
  return (
    b.counts.running - a.counts.running ||
    remaining(b) - remaining(a) ||
    byIdentifier(a.roots[0] ?? "", b.roots[0] ?? "")
  );
}

export function buildChains(
  graph: DependencyGraph,
  runningIds: ReadonlySet<string>,
  statuses: StatusLookup,
): Chain[] {
  const keys = componentKeys(graph);
  const nodes = new Map<string, DependencyNode[]>();
  for (const node of graph.nodes) append(nodes, keys.get(node.id) as string, node);
  const edges = new Map<string, DependencyEdge[]>();
  for (const edge of graph.edges) {
    const key = keys.get(edge.issue_id);
    if (key === undefined || keys.get(edge.blocker_issue_id) !== key) continue;
    append(edges, key, edge);
  }
  return [...nodes.entries()]
    .map(([key, members]) => toChain(members, edges.get(key) ?? [], runningIds, statuses))
    .sort(compareChains);
}

/**
 * The chain with its finished tasks and their waits left out, or null when
 * nothing is left. A task whose blockers have all finished stays, at the top.
 */
export function withoutFinished(chain: Chain): Chain | null {
  const tasks = chain.tasks.filter((task) => task.state !== "done");
  if (tasks.length === 0) return null;
  const open = new Set(tasks.map((task) => task.node.id));
  const edges = chain.edges.filter((edge) => open.has(edge.issue_id) && open.has(edge.blocker_issue_id));
  return {
    ...chain,
    tasks,
    edges,
    drawnEdges: reduceEdges(edges),
    roots: rootsOf(tasks, edges),
    counts: countTasks(tasks),
  };
}
