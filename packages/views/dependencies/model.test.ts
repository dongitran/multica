// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CARD_HEIGHT, layoutDiagram } from "./layout";
import { buildDiagram, reduceEdges, taskState, withoutFinished, type StatusLookup } from "./model";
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
    ["running even when finished", node("A", { closed: true }), 0, true, "running"],
    ["waiting on an open blocker", node("A"), 1, false, "waiting"],
    ["ready to start", node("A"), 0, false, "ready"],
    ["parked in the backlog", node("A", { status: "backlog" }), 0, false, "open"],
    ["already started", node("A", { status: "in_progress" }), 0, false, "open"],
  ])("reports %s", (_name, task, blockers, running, expected) => {
    expect(taskState(task, blockers, running, statuses)).toBe(expected);
  });
});

describe("buildDiagram", () => {
  const diagram = buildDiagram(sampleGraph, new Set(["MUL-2"]), statuses);
  const identifiers = (tasks: typeof diagram.tasks) => tasks.map((task) => task.node.identifier);

  it("puts unrelated waits on the same diagram, in identifier order", () => {
    expect(identifiers(diagram.tasks)).toEqual(["MUL-1", "MUL-2", "MUL-3", "MUL-4", "MUL-8", "MUL-9"]);
    expect(diagram.counts).toEqual({ total: 6, done: 3, running: 1, waiting: 2, ready: 0 });
  });

  it("leaves finished tasks and their waits out", () => {
    const open = withoutFinished(diagram);
    expect(identifiers(open.tasks)).toEqual(["MUL-2", "MUL-3", "MUL-4"]);
    expect(open.counts).toEqual({ total: 3, done: 0, running: 1, waiting: 2, ready: 0 });
    expect(pairs(open.drawnEdges)).toEqual(["MUL-2>MUL-3", "MUL-3>MUL-4"]);
  });

  it("shows tasks as ready once what linked them has finished", () => {
    const open = withoutFinished(
      buildDiagram(
        {
          nodes: [node("A", { closed: true }), node("B"), node("C")],
          edges: [waits("B", "A"), waits("C", "A")],
          truncated: false,
        },
        new Set(),
        statuses,
      ),
    );
    expect(open.edges).toEqual([]);
    expect(open.tasks.map((task) => task.state)).toEqual(["ready", "ready"]);
  });

  it("counts every open blocker, including the ones not drawn", () => {
    const tasks = new Map(diagram.tasks.map((task) => [task.node.identifier, task]));
    expect(tasks.get("MUL-4")).toMatchObject({ state: "waiting", openBlockerCount: 2 });
    expect(tasks.get("MUL-3")).toMatchObject({ state: "waiting", openBlockerCount: 1 });
    expect(tasks.get("MUL-2")).toMatchObject({ state: "running", openBlockerCount: 0 });
  });

  it("treats a blocker the viewer cannot see as still blocking", () => {
    const hidden = buildDiagram(
      { nodes: [node("A", { hidden_blocker_count: 1 })], edges: [], truncated: false },
      new Set(),
      statuses,
    );
    expect(hidden.tasks[0]).toMatchObject({ state: "waiting", openBlockerCount: 1 });
  });

  it("ignores a wait whose other task is not on the diagram", () => {
    const partial = buildDiagram(
      { nodes: [node("B")], edges: [waits("B", "A")], truncated: true },
      new Set(),
      statuses,
    );
    expect(partial.edges).toEqual([]);
  });
});

describe("working sub-issues", () => {
  const partOf = (parent: string, child: string) => ({ issue_id: parent, blocker_issue_id: child, via: "parent" });
  const graph = {
    nodes: ["MUL-1", "MUL-2", "MUL-3", "MUL-4"].map((id) => node(id)),
    edges: [waits("MUL-2", "MUL-1"), partOf("MUL-4", "MUL-2"), partOf("MUL-4", "MUL-3")],
    truncated: false,
  };
  const diagram = buildDiagram(graph, new Set(["MUL-2", "MUL-3"]), statuses);
  const tasks = new Map(diagram.tasks.map((task) => [task.node.identifier, task]));

  it("joins a sub-issue to its parent without making the parent wait", () => {
    expect(tasks.get("MUL-4")).toMatchObject({ openBlockerCount: 0, state: "ready" });
    expect(diagram.counts).toEqual({ total: 4, done: 0, running: 2, waiting: 0, ready: 2 });
    expect(pairs(diagram.drawnEdges)).toEqual(["MUL-1>MUL-2", "MUL-2>MUL-4", "MUL-3>MUL-4"]);
  });

  it("draws the parent below the sub-issue, on a link marked as such", () => {
    const layout = layoutDiagram(diagram);
    const y = new Map(layout.tasks.map((task) => [task.node.identifier, task.y]));
    expect(y.get("MUL-4")).toBeGreaterThan(y.get("MUL-2") ?? 0);
    expect(layout.edges.map((edge) => [edge.id, edge.part])).toEqual([
      ["MUL-1->MUL-2", false],
      ["MUL-2->MUL-4", true],
      ["MUL-3->MUL-4", true],
    ]);
  });

  it("leaves the link out when the waits already order the two", () => {
    const ordered = buildDiagram(
      {
        nodes: ["MUL-1", "MUL-2", "MUL-3"].map((id) => node(id)),
        edges: [waits("MUL-2", "MUL-1"), waits("MUL-3", "MUL-2"), partOf("MUL-3", "MUL-1"), partOf("MUL-1", "MUL-2")],
        truncated: false,
      },
      new Set(),
      statuses,
    );
    expect(pairs(ordered.drawnEdges)).toEqual(["MUL-1>MUL-2", "MUL-2>MUL-3"]);
  });

  it("keeps a finished task while an agent works on it", () => {
    const rerun = withoutFinished(
      buildDiagram({ nodes: [node("A", { closed: true })], edges: [], truncated: false }, new Set(["A"]), statuses),
    );
    expect(rerun.tasks.map((task) => task.state)).toEqual(["running"]);
    expect(rerun.counts).toMatchObject({ total: 1, done: 1, running: 1 });
  });
});

describe("layoutDiagram", () => {
  const layout = layoutDiagram(buildDiagram(sampleGraph, new Set(), statuses));
  const at = new Map(layout.tasks.map((task) => [task.node.identifier, task]));

  it("places every task below what it waits for", () => {
    for (const [above, below] of [["MUL-1", "MUL-2"], ["MUL-2", "MUL-3"], ["MUL-3", "MUL-4"]]) {
      expect(at.get(below!)!.y).toBeGreaterThanOrEqual(at.get(above!)!.y + CARD_HEIGHT);
    }
  });

  it("orders sibling tasks left to right by identifier", () => {
    const fork = buildDiagram(
      {
        nodes: ["MUL-1", "MUL-2", "MUL-3", "MUL-10"].map((id) => node(id)),
        edges: [waits("MUL-10", "MUL-1"), waits("MUL-3", "MUL-1"), waits("MUL-2", "MUL-1")],
        truncated: false,
      },
      new Set(),
      statuses,
    );
    const placed = layoutDiagram(fork).tasks.filter((task) => task.node.identifier !== "MUL-1");
    expect(placed.sort((a, b) => a.x - b.x).map((task) => task.node.identifier)).toEqual([
      "MUL-2",
      "MUL-3",
      "MUL-10",
    ]);
  });

  it("orders tasks that hold up the same task left to right by identifier", () => {
    // Both orders of the waits, as the server sorts them by id and not by number.
    for (const edges of [
      [waits("MUL-5", "MUL-3"), waits("MUL-5", "MUL-4")],
      [waits("MUL-5", "MUL-4"), waits("MUL-5", "MUL-3")],
    ]) {
      const join = buildDiagram(
        { nodes: ["MUL-3", "MUL-4", "MUL-5"].map((id) => node(id)), edges, truncated: false },
        new Set(),
        statuses,
      );
      const roots = layoutDiagram(join).tasks.filter((task) => task.node.identifier !== "MUL-5");
      expect(roots.sort((a, b) => a.x - b.x).map((task) => task.node.identifier)).toEqual(["MUL-3", "MUL-4"]);
    }
  });

  it("puts what waits for nothing on the first row, each other task below its lowest blocker", () => {
    // MUL-6 also waits for nothing, but only the end of the long path waits for it.
    const uneven = buildDiagram(
      {
        nodes: ["MUL-1", "MUL-2", "MUL-3", "MUL-4", "MUL-6"].map((id) => node(id)),
        edges: [waits("MUL-2", "MUL-1"), waits("MUL-3", "MUL-2"), waits("MUL-4", "MUL-3"), waits("MUL-4", "MUL-6")],
        truncated: false,
      },
      new Set(),
      statuses,
    );
    const y = new Map(layoutDiagram(uneven).tasks.map((task) => [task.node.identifier, task.y]));
    expect(y.get("MUL-6")).toBe(y.get("MUL-1"));
    const rows = [...new Set(y.values())].sort((a, b) => a - b);
    expect(["MUL-1", "MUL-2", "MUL-3", "MUL-4"].map((id) => rows.indexOf(y.get(id) ?? 0))).toEqual([0, 1, 2, 3]);
  });

  it("draws reduced edges and marks the ones a finished blocker cleared", () => {
    expect(layout.edges.map((edge) => [edge.id, edge.cleared])).toEqual([
      ["MUL-1->MUL-2", true],
      ["MUL-2->MUL-3", false],
      ["MUL-3->MUL-4", false],
      ["MUL-8->MUL-9", true],
    ]);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(CARD_HEIGHT * 4);
  });
});
