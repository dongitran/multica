import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setApiInstance } from "@multica/core/api";
import type { ApiClient } from "@multica/core/api/client";
import type { DependencyGraph } from "@multica/core/api/dependency-graph";
import { NavigationProvider, type NavigationAdapter } from "../navigation";
import { renderWithI18n } from "../test/i18n";
import { DependenciesPage } from "./dependencies-page";
import { node, sampleGraph, waits } from "./test-graph";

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
const drawn = (identifier: string) => screen.findByTestId(`dependency-task-${identifier}`);

describe("DependenciesPage", () => {
  beforeEach(() => {
    getIssueDependencyGraph.mockReset().mockResolvedValue(sampleGraph);
    setApiInstance({
      getIssueDependencyGraph,
      getWorkspaceWorkingAgents: vi.fn().mockResolvedValue([{ agent_id: "a", issue_ids: ["MUL-2"] }]),
      listIssueStatuses: vi.fn().mockResolvedValue({ statuses: [], categories: [] }),
    } as unknown as ApiClient);
  });

  it("shows only unfinished tasks, with where each of them stands", async () => {
    renderPage();
    await drawn("MUL-2");
    await waitFor(() => expect(card("MUL-2")).toHaveAttribute("data-state", "running"));
    expect(within(card("MUL-4")).getByText("Waiting for 2 tasks")).toBeInTheDocument();
    expect(screen.getByText("3 open · 1 working · 2 waiting")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^MUL-3, Task MUL-3/ })).toHaveAttribute("href", "/acme/issues/MUL-3");
    for (const finished of ["MUL-1", "MUL-8", "MUL-9"]) {
      expect(screen.queryByTestId(`dependency-task-${finished}`)).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(getIssueDependencyGraph).toHaveBeenLastCalledWith(expect.objectContaining({ includeClosed: false }));
  });

  it("brings finished tasks and progress back on request", async () => {
    renderPage();
    await drawn("MUL-2");
    fireEvent.click(screen.getByRole("switch", { name: "Show finished" }));
    expect(await drawn("MUL-8")).toHaveAttribute("data-state", "done");
    expect(card("MUL-1")).toHaveAttribute("data-state", "done");
    expect(screen.getByText("3 of 6 done · 1 working · 2 waiting")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Dependencies" })).toHaveAttribute("aria-valuenow", "50");
    expect(getIssueDependencyGraph).toHaveBeenLastCalledWith(expect.objectContaining({ includeClosed: true }));
  });

  it("puts unrelated waits on one diagram without saying where each starts", async () => {
    getIssueDependencyGraph.mockResolvedValue({
      truncated: false,
      nodes: ["MUL-1", "MUL-2", "MUL-5", "MUL-6"].map((identifier) => node(identifier)),
      edges: [waits("MUL-2", "MUL-1"), waits("MUL-6", "MUL-5")],
    });
    renderPage();
    await drawn("MUL-6");
    expect(await screen.findByText("4 open · 1 working · 2 ready · 1 waiting")).toBeInTheDocument();
    expect(screen.queryByText(/Starts at/)).not.toBeInTheDocument();
    expect(card("MUL-1").parentElement).toBe(card("MUL-5").parentElement);
    expect(card("MUL-5").style.top).toBe(card("MUL-1").style.top);
  });

  it("asks for the issues agents are working on and draws them with their parents", async () => {
    getIssueDependencyGraph.mockResolvedValue({
      truncated: false,
      nodes: ["MUL-2", "MUL-7"].map((identifier) => node(identifier)),
      edges: [{ issue_id: "MUL-7", blocker_issue_id: "MUL-2", via: "parent" }],
    });
    renderPage();
    await waitFor(() =>
      expect(getIssueDependencyGraph).toHaveBeenLastCalledWith(
        expect.objectContaining({ workingIssueIds: ["MUL-2"] }),
      ),
    );
    expect(await screen.findByText("2 open · 1 working · 1 ready")).toBeInTheDocument();
    expect(card("MUL-2")).toHaveAttribute("data-state", "running");
    expect(screen.getByTestId("dependency-edge-MUL-2->MUL-7")).toHaveAttribute("data-part", "true");
  });

  it("zooms from the size the diagram is shown at, not from full size", async ({ onTestFinished }) => {
    // jsdom lays nothing out: a narrow page makes the diagram shrink to fit.
    const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(100);
    onTestFinished(() => width.mockRestore());
    renderPage();
    const canvas = (await drawn("MUL-2")).parentElement;
    expect(canvas?.style.transform).toBe("scale(0.6)");
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(canvas?.style.transform).toBe("scale(0.5)");
    fireEvent.click(screen.getByRole("button", { name: "Fit to width" }));
    expect(canvas?.style.transform).toBe("scale(0.6)");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(canvas?.style.transform).toBe("scale(0.7)");
  });

  it("dims everything outside the traced task's own path", async () => {
    getIssueDependencyGraph.mockResolvedValue({
      truncated: false,
      nodes: ["MUL-1", "MUL-2", "MUL-3", "MUL-4"].map((identifier) => node(identifier)),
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
    expect(await drawn("MUL-2")).toBeInTheDocument();
  });
});
