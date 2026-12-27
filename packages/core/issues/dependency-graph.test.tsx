/**
 * @vitest-environment jsdom
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEPENDENCY_REFRESH_DELAY_MS,
  dependencyGraphKey,
  useDependencyGraphRealtime,
} from "./dependency-graph";
import { issueKeys } from "./queries";

const handlers = new Map<string, () => void>();
vi.mock("../realtime/hooks", () => ({
  useWSEvent: (event: string, handler: () => void) => void handlers.set(event, handler),
}));

describe("useDependencyGraphRealtime", () => {
  beforeEach(() => {
    handlers.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const mount = () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const view = renderHook(() => useDependencyGraphRealtime("ws-1"), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: qc }, children),
    });
    return { invalidate, view };
  };

  it("answers a burst of issue events with one refetch of the graph", () => {
    const { invalidate } = mount();
    handlers.get("issue:updated")?.();
    handlers.get("issue:created")?.();
    handlers.get("issue:deleted")?.();
    expect(invalidate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEPENDENCY_REFRESH_DELAY_MS);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: dependencyGraphKey("ws-1") });
  });

  it("drops a pending refetch when the page closes", () => {
    const { invalidate, view } = mount();
    handlers.get("issue:updated")?.();
    view.unmount();
    vi.advanceTimersByTime(DEPENDENCY_REFRESH_DELAY_MS);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("sits under the workspace issue keys that other writes invalidate", () => {
    expect(dependencyGraphKey("ws-1").slice(0, -1)).toEqual(issueKeys.all("ws-1"));
  });
});
