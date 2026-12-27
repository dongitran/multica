import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import type { ApiClient } from "@multica/core/api/client";
import type { DependencyGraph } from "@multica/core/api/dependency-graph";
import { NavigationProvider, type NavigationAdapter } from "../navigation";
import { renderWithI18n } from "../test/i18n";
import { DependenciesPage } from "./dependencies-page";
import { sampleGraph } from "./test-graph";

vi.mock("../common/actor-avatar", () => ({ ActorAvatar: () => null }));
vi.mock("@multica/core/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/hooks")>()),
  useWorkspaceId: () => "ws-1",
}));
vi.mock("@multica/core/paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@multica/core/paths")>();
  return { ...actual, useWorkspacePaths: () => actual.paths.workspace("acme") };
});
vi.mock("@multica/core/issues/dependency-graph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@multica/core/issues/dependency-graph")>()),
  useDependencyGraphRealtime: vi.fn(),
}));

const adapter: NavigationAdapter = {
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  pathname: "/acme/dependencies",
  searchParams: new URLSearchParams(),
  hash: "",
  getShareableUrl: (path) => path,
};

const getIssueDependencyGraph = vi.fn<() => Promise<DependencyGraph>>();

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithI18n(
    <QueryClientProvider client={qc}>
      <NavigationProvider value={adapter}>
        <DependenciesPage />
      </NavigationProvider>
    </QueryClientProvider>,
  );
}

const card = (identifier: string) => screen.getByTestId(`dependency-task-${identifier}`);

describe("DependenciesPage", () => {
  beforeEach(() => {
    getIssueDependencyGraph.mockReset().mockResolvedValue(sampleGraph);
    setApiInstance({
      getIssueDependencyGraph,
      getWorkspaceWorkingAgents: vi.fn().mockResolvedValue([{ agent_id: "a", issue_ids: ["MUL-2"] }]),
      listIssueStatuses: vi.fn().mockResolvedValue({ statuses: [], categories: [] }),
    } as unknown as ApiClient);
  });

  it("shows each unfinished chain with where every task stands", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Starts at MUL-1" })).toBeInTheDocument();
    await waitFor(() => expect(card("MUL-2")).toHaveAttribute("data-state", "running"));
    expect(card("MUL-1")).toHaveAttribute("data-state", "done");
    expect(within(card("MUL-4")).getByText("Waiting for 2 tasks")).toBeInTheDocument();
    expect(screen.getByText("1 of 4 done · 1 working · 2 waiting")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^MUL-3, Task MUL-3/ })).toHaveAttribute("href", "/acme/issues/MUL-3");
    expect(screen.queryByTestId("dependency-task-MUL-9")).not.toBeInTheDocument();
  });

  it("brings finished chains back on request", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Starts at MUL-1" });
    fireEvent.click(screen.getByRole("switch", { name: "Show finished" }));
    expect(screen.getByRole("heading", { name: "Starts at MUL-8" })).toBeInTheDocument();
  });

  it("dims everything outside the traced task's own path", async () => {
    getIssueDependencyGraph.mockResolvedValue({
      ...sampleGraph,
      edges: [
        { issue_id: "MUL-2", blocker_issue_id: "MUL-1", via: "manual" },
        { issue_id: "MUL-3", blocker_issue_id: "MUL-1", via: "manual" },
        { issue_id: "MUL-4", blocker_issue_id: "MUL-3", via: "manual" },
      ],
    });
    renderPage();
    await screen.findByTestId("dependency-task-MUL-4");
    fireEvent.pointerEnter(card("MUL-4"));
    expect(card("MUL-2")).toHaveAttribute("data-dimmed");
    expect(card("MUL-1")).not.toHaveAttribute("data-dimmed");
    expect(card("MUL-3")).not.toHaveAttribute("data-dimmed");
    fireEvent.pointerLeave(card("MUL-4"));
    expect(card("MUL-2")).not.toHaveAttribute("data-dimmed");
  });

  it("explains how to create a chain when nothing waits", async () => {
    getIssueDependencyGraph.mockResolvedValue({ nodes: [], edges: [], truncated: false });
    renderPage();
    expect(await screen.findByText("Nothing is waiting")).toBeInTheDocument();
  });

  it("offers a retry when loading fails", async () => {
    getIssueDependencyGraph.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Starts at MUL-1" })).toBeInTheDocument();
  });
});
