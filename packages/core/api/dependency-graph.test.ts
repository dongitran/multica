// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./client";

const serve = (body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));

afterEach(() => vi.unstubAllGlobals());

describe("ApiClient.getIssueDependencyGraph", () => {
  const client = () => new ApiClient("https://api.example.test");

  it("fills defaults a server may leave out", async () => {
    serve({
      nodes: [{ id: "a", identifier: "MUL-1" }],
      edges: [{ issue_id: "b", blocker_issue_id: "a" }],
    });
    const graph = await client().getIssueDependencyGraph();
    expect(graph.nodes[0]).toMatchObject({
      title: "",
      status: "todo",
      closed: false,
      hidden_blocker_count: 0,
      assignee_id: null,
    });
    expect(graph.edges[0]?.via).toBe("manual");
    expect(graph.truncated).toBe(false);
  });

  it("keeps the page usable when one field has an unexpected type", async () => {
    serve({ nodes: [{ id: "a", identifier: "MUL-1", stage: "two", closed: "yes" }], edges: [] });
    const graph = await client().getIssueDependencyGraph();
    expect(graph.nodes[0]).toMatchObject({ stage: null, closed: false });
  });

  it("asks for finished waits only when told to", async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json({ nodes: [], edges: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await client().getIssueDependencyGraph();
    await client().getIssueDependencyGraph({ includeClosed: true });
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).search)).toEqual(["", "?include_closed=true"]);
  });

  it("names the issues being worked on, so they come back too", async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json({ nodes: [], edges: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await client().getIssueDependencyGraph({ workingIssueIds: [] });
    await client().getIssueDependencyGraph({ includeClosed: true, workingIssueIds: ["a", "b"] });
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).search)).toEqual([
      "",
      "?include_closed=true&working_issue_ids=a%2Cb",
    ]);
  });

  it("rejects a response that is not a graph", async () => {
    serve({ nodes: "nope" });
    await expect(client().getIssueDependencyGraph()).rejects.toThrow("malformed");
  });
});
