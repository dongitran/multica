import { Graph, layout } from "@dagrejs/dagre";
import { isPartLink, type Diagram, type DiagramTask } from "./model";

export const CARD_WIDTH = 240;
export const CARD_HEIGHT = 80;
const COLUMN_GAP = 24;
const ROW_GAP = 56;
const PADDING = 16;

export interface PlacedTask extends DiagramTask {
  x: number;
  y: number;
}

export interface PlacedEdge {
  id: string;
  from: string;
  to: string;
  path: string;
  /** The blocker is done, so this wait no longer holds anything back. */
  cleared: boolean;
  /** Joins a sub-issue to its parent: not a wait. */
  part: boolean;
}

export interface DiagramLayout {
  tasks: PlacedTask[];
  edges: PlacedEdge[];
  width: number;
  height: number;
}

/** A vertical S-curve from the bottom of the blocker to the top of the waiter. */
function curve(from: PlacedTask, to: PlacedTask): string {
  const sx = from.x + CARD_WIDTH / 2;
  const sy = from.y + CARD_HEIGHT;
  const tx = to.x + CARD_WIDTH / 2;
  const ty = to.y;
  const bend = Math.min(ROW_GAP * 0.6, Math.max(0, (ty - sy) / 2));
  return `M${sx},${sy} C${sx},${sy + bend} ${tx},${ty - bend} ${tx},${ty}`;
}

/**
 * Ranks the diagram top to bottom: what waits for nothing is on the first row,
 * every other task one row below its lowest blocker. dagre ranks that way with
 * its longest-path ranker when the waits it is given point upwards.
 */
export function layoutDiagram(diagram: Diagram): DiagramLayout {
  const graph = new Graph();
  graph.setGraph({
    rankdir: "BT",
    ranker: "longest-path",
    nodesep: COLUMN_GAP,
    ranksep: ROW_GAP,
    marginx: PADDING,
    marginy: PADDING,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const task of diagram.tasks) {
    graph.setNode(task.node.id, { width: CARD_WIDTH, height: CARD_HEIGHT });
  }
  // Tasks are in identifier order. dagre places cards of one row in the reverse
  // of the order their edges were added, so add the highest identifiers first.
  const order = new Map(diagram.tasks.map((task, index) => [task.node.id, index]));
  const position = (id: string) => order.get(id) ?? 0;
  const edgesDescending = [...diagram.drawnEdges].sort(
    (a, b) =>
      position(b.issue_id) - position(a.issue_id) || position(b.blocker_issue_id) - position(a.blocker_issue_id),
  );
  for (const edge of edgesDescending) {
    graph.setEdge(edge.issue_id, edge.blocker_issue_id);
  }
  layout(graph);

  // dagre reports centres; cards are positioned by their top-left corner.
  const tasks = diagram.tasks.map((task) => {
    const at = graph.node(task.node.id);
    return { ...task, x: (at.x ?? 0) - CARD_WIDTH / 2, y: (at.y ?? 0) - CARD_HEIGHT / 2 };
  });
  const byId = new Map(tasks.map((task) => [task.node.id, task]));
  const edges = diagram.drawnEdges.flatMap((edge) => {
    const from = byId.get(edge.blocker_issue_id);
    const to = byId.get(edge.issue_id);
    if (!from || !to) return [];
    const part = isPartLink(edge);
    return [{
      id: `${from.node.id}->${to.node.id}`,
      from: from.node.id,
      to: to.node.id,
      path: curve(from, to),
      cleared: !part && from.node.closed,
      part,
    }];
  });
  const label = graph.graph();
  return { tasks, edges, width: label.width ?? 0, height: label.height ?? 0 };
}
