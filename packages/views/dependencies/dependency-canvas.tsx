"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { cn } from "@multica/ui/lib/utils";
import { DependencyCard } from "./dependency-card";
import type { DiagramLayout, PlacedEdge } from "./layout";
import { blockersOf, dependentsOf, reachableFrom, type Diagram } from "./model";

/** The traced task, everything it waits for and everything waiting on it. */
function useTrace(diagram: Diagram) {
  const [traced, setTraced] = useState<string | null>(null);
  const related = useMemo(() => {
    if (!traced) return null;
    return new Set([
      traced,
      ...reachableFrom(blockersOf(diagram.edges), traced),
      ...reachableFrom(dependentsOf(diagram.edges), traced),
    ]);
  }, [diagram.edges, traced]);
  return { related, setTraced };
}

function Edges({ layout, related }: { layout: DiagramLayout; related: ReadonlySet<string> | null }) {
  const id = useId();
  const marker = (edge: PlacedEdge) => `url(#${id}-${edge.cleared ? "cleared" : "pending"})`;
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-visible"
      width={layout.width}
      height={layout.height}
    >
      <defs>
        {(["cleared", "pending"] as const).map((kind) => (
          <marker key={kind} id={`${id}-${kind}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0,0 L8,4 L0,8 z" className={kind === "cleared" ? "fill-muted-foreground/40" : "fill-muted-foreground"} />
          </marker>
        ))}
      </defs>
      {layout.edges.map((edge) => (
        <path
          key={edge.id}
          data-testid={`dependency-edge-${edge.id}`}
          data-cleared={edge.cleared || undefined}
          data-part={edge.part || undefined}
          d={edge.path}
          fill="none"
          // A sub-issue's link to its parent is dotted and has no arrow.
          strokeWidth={edge.part ? 2 : 1.5}
          strokeDasharray={edge.part ? "0 6" : edge.cleared ? "4 4" : undefined}
          strokeLinecap={edge.part ? "round" : undefined}
          markerEnd={edge.part ? undefined : marker(edge)}
          className={cn(
            edge.cleared ? "stroke-muted-foreground/40" : "stroke-muted-foreground",
            related && !(related.has(edge.from) && related.has(edge.to)) && "opacity-20",
          )}
        />
      ))}
    </svg>
  );
}

interface DependencyCanvasProps {
  wsId: string;
  diagram: Diagram;
  layout: DiagramLayout;
  zoom: number;
}

export function DependencyCanvas({ wsId, diagram, layout, zoom }: DependencyCanvasProps) {
  const { related, setTraced } = useTrace(diagram);
  const onTrace = useCallback((taskId: string | null) => setTraced(taskId), [setTraced]);
  return (
    <div className="overflow-x-auto">
      <div className="relative mx-auto" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}
        >
          <Edges layout={layout} related={related} />
          {layout.tasks.map((task) => (
            <DependencyCard
              key={task.node.id}
              wsId={wsId}
              task={task}
              dimmed={related !== null && !related.has(task.node.id)}
              onTrace={onTrace}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
