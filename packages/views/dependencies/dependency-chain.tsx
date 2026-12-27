"use client";

import { useId, useMemo } from "react";
import { Progress } from "@multica/ui/components/ui/progress";
import { useT } from "../i18n";
import { computeFitZoom } from "../issues/components/issue-tree-layout";
import { DependencyCanvas } from "./dependency-canvas";
import { layoutChain } from "./layout";
import type { Chain } from "./model";

/** Below this, cards stop being readable: scroll sideways instead. */
export const MIN_FIT_ZOOM = 0.6;
const SHOWN_ROOTS = 3;

/** Progress is only known when finished tasks are loaded; otherwise count the open ones. */
function useChainSummary({ counts }: Chain, showFinished: boolean): string {
  const { t } = useT("dependencies");
  return [
    showFinished
      ? t(($) => $.chain.done, { done: counts.done, total: counts.total })
      : t(($) => $.chain.open, { count: counts.total }),
    counts.running > 0 && t(($) => $.chain.running, { count: counts.running }),
    counts.ready > 0 && t(($) => $.chain.ready, { count: counts.ready }),
    counts.waiting > 0 && t(($) => $.chain.waiting, { count: counts.waiting }),
  ]
    .filter(Boolean)
    .join(" · ");
}

interface DependencyChainProps {
  wsId: string;
  chain: Chain;
  showFinished: boolean;
  /** The viewer's zoom, or null to fit the chain to `width`. */
  zoom: number | null;
  width: number;
}

export function DependencyChain({ wsId, chain, showFinished, zoom, width }: DependencyChainProps) {
  const { t } = useT("dependencies");
  const headingId = useId();
  const layout = useMemo(() => layoutChain(chain), [chain]);
  const summary = useChainSummary(chain, showFinished);
  const shownZoom =
    zoom ?? computeFitZoom(width, Number.MAX_SAFE_INTEGER, layout.width, layout.height, MIN_FIT_ZOOM, 1);
  const roots = chain.roots.slice(0, SHOWN_ROOTS).join(", ");
  const title = t(($) => $.chain.title, {
    roots: chain.roots.length > SHOWN_ROOTS ? `${roots}…` : roots,
  });

  return (
    <section aria-labelledby={headingId} className="rounded-xl border border-surface-border">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-surface-border px-4 py-2">
        <h2 id={headingId} className="text-body font-medium text-foreground">
          {title}
        </h2>
        <span className="text-caption text-muted-foreground">{summary}</span>
        {showFinished && (
          <Progress
            aria-label={title}
            value={chain.counts.total ? (chain.counts.done / chain.counts.total) * 100 : 0}
            className="ml-auto w-40"
          />
        )}
      </header>
      <DependencyCanvas wsId={wsId} chain={chain} layout={layout} zoom={shownZoom} />
    </section>
  );
}
