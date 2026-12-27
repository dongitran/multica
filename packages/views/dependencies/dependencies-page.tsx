"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@multica/ui/components/ui/empty";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { Network } from "@multica/ui/icons";
import { useT } from "../i18n";
import { CollectionPageHeader } from "../layout/collection-page";
import { DependenciesToolbar } from "./dependencies-toolbar";
import { DependencyDiagram } from "./dependency-diagram";
import { withoutFinished } from "./model";
import { useDiagram } from "./use-diagram";
import { useWidth } from "./use-width";

function Notice({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {body && <EmptyDescription>{body}</EmptyDescription>}
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  );
}

interface WaitsProps {
  wsId: string;
  showFinished: boolean;
  zoom: number | null;
  onFit: (zoom: number) => void;
}

function Waits({ wsId, showFinished, zoom, onFit }: WaitsProps) {
  const { t } = useT("dependencies");
  const { diagram, includesClosed, truncated, isPending, isError, retry } = useDiagram(wsId, showFinished);
  const { ref, width } = useWidth();
  const shown = useMemo(
    () => (diagram && !includesClosed ? withoutFinished(diagram) : diagram),
    [diagram, includesClosed],
  );

  if (isPending) return <Skeleton className="m-4 h-64" />;
  if (isError) {
    return (
      <Notice title={t(($) => $.error.title)}>
        <Button variant="outline" size="sm" onClick={retry}>
          {t(($) => $.error.retry)}
        </Button>
      </Notice>
    );
  }
  if (!shown || shown.tasks.length === 0) {
    return <Notice title={t(($) => $.empty.title)} body={t(($) => $.empty.body)} />;
  }
  return (
    <div className="flex flex-col gap-4 p-4">
      {truncated && <p role="status" className="text-caption text-warning">{t(($) => $.truncated)}</p>}
      <div ref={ref}>
        <DependencyDiagram
          wsId={wsId}
          diagram={shown}
          showFinished={includesClosed}
          zoom={zoom}
          onFit={onFit}
          width={width}
        />
      </div>
    </div>
  );
}

/** Every wait in the workspace on one diagram, blockers above what they hold up. */
export function DependenciesPage() {
  const { t } = useT("dependencies");
  const wsId = useWorkspaceId();
  const [showFinished, setShowFinished] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fit, setFit] = useState(1);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CollectionPageHeader
        icon={Network}
        title={t(($) => $.title)}
        actions={
          <DependenciesToolbar
            showFinished={showFinished}
            onShowFinishedChange={setShowFinished}
            zoom={zoom}
            fit={fit}
            onZoomChange={setZoom}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Waits key={wsId} wsId={wsId} showFinished={showFinished} zoom={zoom} onFit={setFit} />
      </div>
    </div>
  );
}
