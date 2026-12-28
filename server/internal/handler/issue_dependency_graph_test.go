package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
)

func dependencyGraphAs(t *testing.T, userID string, query ...string) IssueDependencyGraphResponse {
	t.Helper()
	var graph IssueDependencyGraphResponse
	path := "/api/issues/dependency-graph?workspace_id=" + testWorkspaceID + strings.Join(query, "")
	req := asUser(newRequest(http.MethodGet, path, nil), userID)
	testutil.Call(t, testHandler.GetIssueDependencyGraph, req).Want(http.StatusOK).JSON(&graph)
	return graph
}

func dependencyNodes(graph IssueDependencyGraphResponse) map[string]IssueDependencyNodeResponse {
	nodes := make(map[string]IssueDependencyNodeResponse, len(graph.Nodes))
	for _, node := range graph.Nodes {
		nodes[node.ID] = node
	}
	return nodes
}

// dependencyVia returns how issue waits for blocker, or "" when it does not.
func dependencyVia(graph IssueDependencyGraphResponse, issueID, blockerID string) string {
	for _, edge := range graph.Edges {
		if edge.IssueID == issueID && edge.BlockerIssueID == blockerID {
			return edge.Via
		}
	}
	return ""
}

func TestIssueDependencyGraphManualAndStageEdges(t *testing.T) {
	first := blockerTestIssue(t, map[string]any{"status": "done"})
	second := blockerTestIssue(t, map[string]any{"status": "todo", "blocked_by": []string{first.ID}})
	parent := blockerTestIssue(t, map[string]any{"status": "todo"})
	stageOne := blockerTestIssue(t, map[string]any{"status": "todo", "parent_issue_id": parent.ID, "stage": 1})
	stageTwo := blockerTestIssue(t, map[string]any{"status": "todo", "parent_issue_id": parent.ID, "stage": 2})
	unrelated := blockerTestIssue(t, map[string]any{"status": "todo"})

	graph := dependencyGraphAs(t, testUserID)
	nodes := dependencyNodes(graph)

	if got := dependencyVia(graph, second.ID, first.ID); got != "manual" {
		t.Fatalf("manual edge via = %q", got)
	}
	if got := dependencyVia(graph, stageTwo.ID, stageOne.ID); got != "stage" {
		t.Fatalf("stage edge via = %q", got)
	}
	if !nodes[first.ID].Closed || nodes[second.ID].Closed {
		t.Fatalf("closed flags: first=%v second=%v", nodes[first.ID].Closed, nodes[second.ID].Closed)
	}
	if nodes[second.ID].Identifier != second.Identifier || nodes[second.ID].Title != second.Title {
		t.Fatalf("node projection: %+v", nodes[second.ID])
	}
	for _, id := range []string{unrelated.ID, parent.ID} {
		if _, ok := nodes[id]; ok {
			t.Fatalf("issue without a wait is in the graph: %+v", nodes[id])
		}
	}
}

func TestIssueDependencyGraphLeavesOutFinishedWaits(t *testing.T) {
	root := blockerTestIssue(t, map[string]any{"status": "done"})
	finished := blockerTestIssue(t, map[string]any{"status": "done", "blocked_by": []string{root.ID}})
	open := blockerTestIssue(t, map[string]any{"status": "in_review", "blocked_by": []string{finished.ID}})
	dropped := blockerTestIssue(t, map[string]any{"status": "cancelled", "blocked_by": []string{open.ID}})

	graph := dependencyGraphAs(t, testUserID)
	nodes := dependencyNodes(graph)
	// The open issue stays, with the finished blocker that explains why it is free.
	if got := dependencyVia(graph, open.ID, finished.ID); got != "manual" {
		t.Fatalf("open issue lost its blocker: %q", got)
	}
	if !nodes[finished.ID].Closed {
		t.Fatalf("finished blocker not marked closed: %+v", nodes[finished.ID])
	}
	for _, id := range []string{root.ID, dropped.ID} {
		if _, ok := nodes[id]; ok {
			t.Fatalf("history is in the default graph: %+v", nodes[id])
		}
	}

	all := dependencyGraphAs(t, testUserID, "&include_closed=true")
	for _, wait := range [][2]string{{finished.ID, root.ID}, {open.ID, finished.ID}, {dropped.ID, open.ID}} {
		if got := dependencyVia(all, wait[0], wait[1]); got != "manual" {
			t.Fatalf("include_closed lost a wait: %v", wait)
		}
	}
}

func TestIssueDependencyGraphAddsWorkingIssues(t *testing.T) {
	parent := blockerTestIssue(t, map[string]any{"status": "in_progress"})
	child := blockerTestIssue(t, map[string]any{"status": "todo", "parent_issue_id": parent.ID, "stage": 1})
	idle := blockerTestIssue(t, map[string]any{"status": "todo", "parent_issue_id": parent.ID, "stage": 1})
	alone := blockerTestIssue(t, map[string]any{"status": "in_progress"})

	if _, ok := dependencyNodes(dependencyGraphAs(t, testUserID))[child.ID]; ok {
		t.Fatal("a sub-issue nothing waits for is on the graph without being worked on")
	}

	graph := dependencyGraphAs(t, testUserID, "&working_issue_ids="+child.ID+","+alone.ID)
	nodes := dependencyNodes(graph)
	for _, id := range []string{parent.ID, child.ID, alone.ID} {
		if _, ok := nodes[id]; !ok {
			t.Fatalf("working issue or its parent %s is missing", id)
		}
	}
	if _, ok := nodes[idle.ID]; ok {
		t.Fatal("a sub-issue nobody is working on was added")
	}
	if got := dependencyVia(graph, parent.ID, child.ID); got != "parent" {
		t.Fatalf("link from the sub-issue to its parent: via = %q", got)
	}

	req := asUser(newRequest(http.MethodGet, "/api/issues/dependency-graph?workspace_id="+testWorkspaceID+"&working_issue_ids=nope", nil), testUserID)
	testutil.Call(t, testHandler.GetIssueDependencyGraph, req).Want(http.StatusBadRequest)
}

func TestIssueDependencyGraphHidesPrivateProjectIssues(t *testing.T) {
	f := newPrivateProjectFixture(t)
	ctx := context.Background()
	if err := service.AddIssueBlocker(ctx, testHandler.Queries, parseUUID(testWorkspaceID), parseUUID(f.publicIssue), parseUUID(f.secretIssue), "member", parseUUID(testUserID)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { dbfx.Exec(t, "DELETE FROM issue_blocker WHERE issue_id = $1", f.publicIssue) })

	insider := dependencyGraphAs(t, f.insider)
	if got := dependencyVia(insider, f.publicIssue, f.secretIssue); got != "manual" {
		t.Fatalf("project member lost the edge: %q", got)
	}

	outsider := dependencyGraphAs(t, f.outsider)
	nodes := dependencyNodes(outsider)
	if _, ok := nodes[f.secretIssue]; ok {
		t.Fatalf("outsider sees the private issue: %+v", nodes[f.secretIssue])
	}
	if got := dependencyVia(outsider, f.publicIssue, f.secretIssue); got != "" {
		t.Fatalf("outsider sees an edge to the private issue: %q", got)
	}
	if got := nodes[f.publicIssue].HiddenBlockerCount; got != 1 {
		t.Fatalf("hidden blocker count = %d, want 1", got)
	}

	asked := dependencyNodes(dependencyGraphAs(t, f.outsider, "&working_issue_ids="+f.secretIssue))
	if _, ok := asked[f.secretIssue]; ok {
		t.Fatal("asking for a working issue reveals one from a private project")
	}
}

func TestIssueDependencyGraphReportsTruncation(t *testing.T) {
	blocker := blockerTestIssue(t, map[string]any{"status": "todo"})
	blockerTestIssue(t, map[string]any{"status": "todo", "blocked_by": []string{blocker.ID}})
	blockerTestIssue(t, map[string]any{"status": "todo", "blocked_by": []string{blocker.ID}})

	limit := issueDependencyGraphMaxEdges
	issueDependencyGraphMaxEdges = 1
	t.Cleanup(func() { issueDependencyGraphMaxEdges = limit })

	graph := dependencyGraphAs(t, testUserID)
	if !graph.Truncated || len(graph.Edges) > 1 {
		t.Fatalf("truncated=%v edges=%d", graph.Truncated, len(graph.Edges))
	}
}

func TestIssueDependencyGraphForGuests(t *testing.T) {
	f := newGuestFixture(t)
	ctx := context.Background()
	for _, blocker := range []string{f.looseIssue, f.otherIssue} {
		if err := service.AddIssueBlocker(ctx, testHandler.Queries, parseUUID(testWorkspaceID), parseUUID(f.sharedIssue), parseUUID(blocker), "member", parseUUID(testUserID)); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { dbfx.Exec(t, "DELETE FROM issue_blocker WHERE issue_id = $1", f.sharedIssue) })

	var graph IssueDependencyGraphResponse
	guestRequest(t, testHandler.GetIssueDependencyGraph, f.guest, http.MethodGet, "/api/issues/dependency-graph", nil).
		Want(http.StatusOK).JSON(&graph)
	nodes := dependencyNodes(graph)

	for _, id := range []string{f.looseIssue, f.otherIssue} {
		if _, ok := nodes[id]; ok {
			t.Fatalf("guest sees an issue outside its projects: %+v", nodes[id])
		}
	}
	if len(graph.Edges) != 0 {
		t.Fatalf("guest sees edges to hidden issues: %+v", graph.Edges)
	}
	if got := nodes[f.sharedIssue].HiddenBlockerCount; got != 2 {
		t.Fatalf("hidden blocker count = %d, want 2", got)
	}
}
