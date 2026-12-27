"use client";

import { IconButton } from "@multica/ui/components/common/icon-button";
import { Switch } from "@multica/ui/components/ui/switch";
import { Minus, Plus, Scan } from "@multica/ui/icons";
import { useT } from "../i18n";
import {
  clampTreeZoom,
  MAX_TREE_ZOOM,
  MIN_TREE_ZOOM,
  TREE_ZOOM_STEP,
} from "../issues/components/issue-tree-layout";

interface DependenciesToolbarProps {
  showFinished: boolean;
  onShowFinishedChange: (next: boolean) => void;
  /** null while the diagram fits itself to the page. */
  zoom: number | null;
  /** The zoom that fits, which is what is shown while `zoom` is null. */
  fit: number;
  onZoomChange: (next: number | null) => void;
}

export function DependenciesToolbar({
  showFinished,
  onShowFinishedChange,
  zoom,
  fit,
  onZoomChange,
}: DependenciesToolbarProps) {
  const { t } = useT("dependencies");
  const shown = zoom ?? fit;
  const step = (delta: number) => onZoomChange(clampTreeZoom(shown + delta));
  return (
    <>
      <label className="mr-2 flex items-center gap-2 text-caption text-muted-foreground">
        <Switch size="sm" checked={showFinished} onCheckedChange={onShowFinishedChange} />
        {t(($) => $.show_finished)}
      </label>
      <IconButton
        label={t(($) => $.zoom.out)}
        disabled={shown <= MIN_TREE_ZOOM}
        onClick={() => step(-TREE_ZOOM_STEP)}
      >
        <Minus />
      </IconButton>
      <IconButton
        label={t(($) => $.zoom.in)}
        disabled={shown >= MAX_TREE_ZOOM}
        onClick={() => step(TREE_ZOOM_STEP)}
      >
        <Plus />
      </IconButton>
      <IconButton label={t(($) => $.zoom.fit)} disabled={zoom === null} onClick={() => onZoomChange(null)}>
        <Scan />
      </IconButton>
    </>
  );
}
