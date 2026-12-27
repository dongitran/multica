"use client";

import { memo } from "react";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { cn } from "@multica/ui/lib/utils";
import { ActorAvatar } from "../common/actor-avatar";
import { useT } from "../i18n";
import { StatusIcon } from "../issues/components/status-icon";
import { useStatusLabel } from "../issues/utils/status-label";
import { AppLink } from "../navigation";
import { CARD_HEIGHT, CARD_WIDTH, type PlacedTask } from "./layout";
import type { TaskState } from "./model";

const FRAME_CLASS: Record<TaskState, string> = {
  done: "border-surface-border bg-surface",
  running: "border-primary bg-surface ring-3 ring-primary/10",
  waiting: "border-surface-border bg-surface",
  ready: "border-success bg-surface",
  open: "border-surface-border bg-surface",
};

const TAG_CLASS: Partial<Record<TaskState, string>> = {
  running: "text-primary",
  waiting: "text-warning",
  ready: "text-success",
};

function useStateTag(task: PlacedTask): string | null {
  const { t } = useT("dependencies");
  if (task.state === "running") return t(($) => $.state.running);
  if (task.state === "ready") return t(($) => $.state.ready);
  if (task.state === "waiting") {
    return t(($) => $.state.waiting, { count: task.openBlockerCount });
  }
  return null;
}

interface DependencyCardProps {
  wsId: string;
  task: PlacedTask;
  /** Another task's chain is being traced, and this one is not part of it. */
  dimmed: boolean;
  onTrace: (taskId: string | null) => void;
}

export const DependencyCard = memo(function DependencyCard({
  wsId,
  task,
  dimmed,
  onTrace,
}: DependencyCardProps) {
  const { node, state } = task;
  const paths = useWorkspacePaths();
  const { colorOf, iconOf, categoryOf } = useIssueStatuses(wsId);
  const statusLabel = useStatusLabel(wsId)(node.status);
  const tag = useStateTag(task);
  const label = [node.identifier, node.title, statusLabel, tag].filter(Boolean).join(", ");

  return (
    <div
      data-testid={`dependency-task-${node.identifier}`}
      data-state={state}
      data-dimmed={dimmed || undefined}
      className={cn(
        "absolute rounded-lg border shadow-surface transition-opacity duration-150 ease-ui-out motion-reduce:transition-none hover:bg-surface-hover",
        FRAME_CLASS[state],
        dimmed && "opacity-30",
      )}
      style={{ left: task.x, top: task.y, width: CARD_WIDTH, height: CARD_HEIGHT }}
      onPointerEnter={() => onTrace(node.id)}
      onPointerLeave={() => onTrace(null)}
    >
      <AppLink
        href={paths.issueDetail(issueRouteRef(node))}
        aria-label={label}
        onFocus={() => onTrace(node.id)}
        onBlur={() => onTrace(null)}
        className="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring"
      />
      <div className="pointer-events-none relative flex h-full flex-col gap-1 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <StatusIcon
            status={node.status}
            color={colorOf(node.status)}
            icon={iconOf(node.status)}
            category={categoryOf(node.status)}
            className="size-3.5 shrink-0"
          />
          <span className="truncate text-micro text-muted-foreground">{node.identifier}</span>
          <span className="flex-1" />
          {tag && <span className={cn("shrink-0 text-micro font-medium", TAG_CLASS[state])}>{tag}</span>}
        </div>
        <div className="flex min-h-0 flex-1 items-start gap-2">
          <span
            className={cn(
              "line-clamp-2 min-w-0 flex-1 text-caption font-medium",
              state === "done" ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {node.title}
          </span>
          {node.assignee_type && node.assignee_id && (
            <ActorAvatar actorType={node.assignee_type} actorId={node.assignee_id} size="sm" className="self-end" />
          )}
        </div>
      </div>
    </div>
  );
});
