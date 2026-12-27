"use client";

import { useEffect, useMemo } from "react";
import { Progress } from "@multica/ui/components/ui/progress";
import { useT } from "../i18n";
import { computeFitZoom } from "../issues/components/issue-tree-layout";
import { DependencyCanvas } from "./dependency-canvas";
import { layoutDiagram } from "./layout";
import type { Diagram } from "./model";

/** Below this, cards stop being readable: scroll sideways instead. */
const MIN_FIT_ZOOM = 0.6;

/** Progress is only known when finished tasks are loaded; otherwise count the open ones. */
function useSummary({ counts }: Diagram, showFinished: boolean): string {
  const { t } = useT("dependencies");
  return [
    showFinished
      ? t(($) => $.summary.done, { done: counts.done, total: counts.total })
      : t(($) => $.summary.open, { count: counts.total }),
    counts.running > 0 && t(($) => $.summary.running, { count: counts.running }),
    counts.ready > 0 && t(($) => $.summary.ready, { count: counts.ready }),
    counts.waiting > 0 && t(($) => $.summary.waiting, { count: counts.waiting }),
  ]
    .filter(Boolean)
    .join(" · ");
}

interface DependencyDiagramProps {
  wsId: string;
  diagram: Diagram;
  showFinished: boolean;
  /** The viewer's zoom, or null to fit the diagram to `width`. */
  zoom: number | null;
  /** Told the zoom that fits, so that the zoom buttons can step from it. */
  onFit: (zoom: number) => void;
  width: number;
}

export function DependencyDiagram({ wsId, diagram, showFinished, zoom, onFit, width }: DependencyDiagramProps) {
  const { t } = useT("dependencies");
  const layout = useMemo(() => layoutDiagram(diagram), [diagram]);
  const summary = useSummary(diagram, showFinished);
  const fit = computeFitZoom(width, Number.MAX_SAFE_INTEGER, layout.width, layout.height, MIN_FIT_ZOOM, 1);
  useEffect(() => onFit(fit), [fit, onFit]);

  return (
    <div className="rounded-xl border border-surface-border">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-surface-border px-4 py-2">
        <p className="text-caption text-muted-foreground">{summary}</p>
        {showFinished && (
          <Progress
            aria-label={t(($) => $.title)}
            value={diagram.counts.total ? (diagram.counts.done / diagram.counts.total) * 100 : 0}
            className="ml-auto w-40"
          />
        )}
      </div>
      <DependencyCanvas wsId={wsId} diagram={diagram} layout={layout} zoom={zoom ?? fit} />
    </div>
  );
}
