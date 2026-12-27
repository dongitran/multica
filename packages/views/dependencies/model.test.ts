// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CARD_HEIGHT, layoutChain } from "./layout";
import { buildChains, isFinished, reduceEdges, taskState, type StatusLookup } from "./model";
import { node, sampleGraph, waits } from "./test-graph";

const statuses: StatusLookup = {
  categoryOf: (status) =>
    status === "done" ? "done" : status === "in_progress" ? "started" : "unstarted",
  isParked: (status) => status === "backlog",
};

const pairs = (edges: { issue_id: string; blocker_issue_id: string }[]) =>
  edges.map((edge) => `${edge.blocker_issue_id}>${edge.issue_id}`);

describe("reduceEdges", () => {
  it("drops a wait that a longer path already implies", () => {
    const edges = [waits("B", "A"), waits("C", "B"), waits("C", "A"), waits("D", "A")];
    expect(pairs(reduceEdges(edges))).toEqual(["A>B", "B>C", "A>D"]);
  });

  it("keeps both sides of a diamond", () => {
    const edges = [waits("B", "A"), waits("C", "A"), waits("D", "B"), waits("D", "C")];
    expect(reduceEdges(edges)).toHaveLength(4);
  });

  it("terminates on a cycle", () => {
    expect(() => reduceEdges([waits("B", "A"), waits("A", "B")])).not.toThrow();
  });
});

describe("taskState", () => {
  it.each([
    ["done", node("A", { closed: true }), 0, false, "done"],
    ["running even while blocked", node("A"), 1, true, "running"],
    ["waiting on an open blocker", node("A"), 1, false, "waiting"],
    ["ready to start", node("A"), 0, false, "ready"],
    ["parked in the backlog", node("A", { status: "backlog" }), 0, false, "open"],
    ["already started", node("A", { status: "in_progress" }), 0, false, "open"],
  ])("reports %s", (_name, task, blockers, running, expected) => {
    expect(taskState(task, blockers, running, statuses)).toBe(expected);
  });
});

describe("buildChains", () => {
  const chains = buildChains(sampleGraph, new Set(["MUL-2"]), statuses);

  it("splits unrelated waits into chains and puts unfinished work first", () => {
    expect(chains.map((chain) => chain.tasks.map((task) => task.node.identifier))).toEqual([
      ["MUL-1", "MUL-2", "MUL-3", "MUL-4"],
      ["MUL-8", "MUL-9"],
    ]);
    expect(chains.map(isFinished)).toEqual([false, true]);
    expect(chains[0]?.roots).toEqual(["MUL-1"]);
  });

  it("counts every open blocker, including the ones not drawn", () => {
    const tasks = new Map(chains[0]?.tasks.map((task) => [task.node.identifier, task]));
    expect(tasks.get("MUL-4")).toMatchObject({ state: "waiting", openBlockerCount: 2 });
    expect(tasks.get("MUL-3")).toMatchObject({ state: "waiting", openBlockerCount: 1 });
    expect(tasks.get("MUL-2")).toMatchObject({ state: "running", openBlockerCount: 0 });
    expect(chains[0]?.counts).toEqual({ total: 4, done: 1, running: 1, waiting: 2, ready: 0 });
  });

  it("treats a blocker the viewer cannot see as still blocking", () => {
    const [chain] = buildChains(
      { nodes: [node("A", { hidden_blocker_count: 1 })], edges: [], truncated: false },
      new Set(),
      statuses,
    );
    expect(chain?.tasks[0]).toMatchObject({ state: "waiting", openBlockerCount: 1 });
  });
});

describe("layoutChain", () => {
  const [chain] = buildChains(sampleGraph, new Set(), statuses);
  const layout = layoutChain(chain!);
  const at = new Map(layout.tasks.map((task) => [task.node.identifier, task]));

  it("places every task below what it waits for", () => {
    for (const [above, below] of [["MUL-1", "MUL-2"], ["MUL-2", "MUL-3"], ["MUL-3", "MUL-4"]]) {
      expect(at.get(below!)!.y).toBeGreaterThanOrEqual(at.get(above!)!.y + CARD_HEIGHT);
    }
  });

  it("orders sibling tasks left to right by identifier", () => {
    const [fork] = buildChains(
      {
        nodes: ["MUL-1", "MUL-2", "MUL-3", "MUL-10"].map((id) => node(id)),
        edges: [waits("MUL-10", "MUL-1"), waits("MUL-3", "MUL-1"), waits("MUL-2", "MUL-1")],
        truncated: false,
      },
      new Set(),
      statuses,
    );
    const placed = layoutChain(fork!).tasks.filter((task) => task.node.identifier !== "MUL-1");
    expect(placed.sort((a, b) => a.x - b.x).map((task) => task.node.identifier)).toEqual([
      "MUL-2",
      "MUL-3",
      "MUL-10",
    ]);
  });

  it("draws reduced edges and marks the ones a finished blocker cleared", () => {
    expect(layout.edges.map((edge) => [edge.id, edge.cleared])).toEqual([
      ["MUL-1->MUL-2", true],
      ["MUL-2->MUL-3", false],
      ["MUL-3->MUL-4", false],
    ]);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(CARD_HEIGHT * 4);
  });
});
