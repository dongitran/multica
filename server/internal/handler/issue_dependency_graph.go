package handler

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// issueDependencyGraphMaxEdges bounds one response. A workspace past it gets
// truncated=true, so the page can say the picture is incomplete.
var issueDependencyGraphMaxEdges = 5000

// dependencyViaParent marks the edge from a sub-issue being worked on to its
// parent. It is drawn, but it is not a wait that holds anything back.
const dependencyViaParent = "parent"

// IssueDependencyNodeResponse is an issue that waits for another, is waited for
// or is being worked on.
type IssueDependencyNodeResponse struct {
	ID            string  `json:"id"`
	Identifier    string  `json:"identifier"`
	Title         string  `json:"title"`
	Status        string  `json:"status"`
	Priority      string  `json:"priority"`
	AssigneeType  *string `json:"assignee_type"`
	AssigneeID    *string `json:"assignee_id"`
	ProjectID     *string `json:"project_id"`
	ParentIssueID *string `json:"parent_issue_id"`
	Stage         *int32  `json:"stage"`
	Closed        bool    `json:"closed"`
	// HiddenBlockerCount counts unfinished blockers the reader may not see.
	// The issue still waits for them, so it must not read as ready.
	HiddenBlockerCount int `json:"hidden_blocker_count"`
}

// IssueDependencyEdgeResponse says that IssueID waits for BlockerIssueID. With
// Via "parent", BlockerIssueID is a sub-issue of IssueID being worked on.
type IssueDependencyEdgeResponse struct {
	IssueID        string `json:"issue_id"`
	BlockerIssueID string `json:"blocker_issue_id"`
	Via            string `json:"via"`
}

// IssueDependencyGraphResponse is the payload of
// GET /api/issues/dependency-graph.
type IssueDependencyGraphResponse struct {
	Nodes     []IssueDependencyNodeResponse `json:"nodes"`
	Edges     []IssueDependencyEdgeResponse `json:"edges"`
	Truncated bool                          `json:"truncated"`
}

// GetIssueDependencyGraph returns the blocker edges of the workspace with the
// issues at their ends, leaving out what the reader cannot see. Edges of
// finished issues are included only with include_closed=true. The issues listed
// in working_issue_ids are included even when nothing waits for them.
func (h *Handler) GetIssueDependencyGraph(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return
	}
	includeClosed := r.URL.Query().Get("include_closed") == "true"
	working, ok := parseUUIDParamList(w, r.URL.Query().Get("working_issue_ids"), "working_issue_ids")
	if !ok {
		return
	}
	resp, err := h.buildIssueDependencyGraph(r.Context(), wsUUID, hidden, includeClosed, working)
	if err != nil {
		if writeQueryCancellation(w, r, err) {
			return
		}
		slog.Warn("load issue dependency graph failed", append(logger.RequestAttrs(r), "workspace_id", workspaceID, "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to load issue dependency graph")
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) buildIssueDependencyGraph(
	ctx context.Context,
	workspaceID pgtype.UUID,
	hidden projectaccess.Hidden,
	includeClosed bool,
	working []pgtype.UUID,
) (IssueDependencyGraphResponse, error) {
	resp := IssueDependencyGraphResponse{Nodes: []IssueDependencyNodeResponse{}, Edges: []IssueDependencyEdgeResponse{}}
	edges, err := h.Queries.ListIssueDependencyEdges(ctx, db.ListIssueDependencyEdgesParams{
		WorkspaceID:   workspaceID,
		IncludeClosed: includeClosed,
		RowLimit:      int32(issueDependencyGraphMaxEdges) + 1,
	})
	if err != nil {
		return resp, fmt.Errorf("list dependency edges: %w", err)
	}
	if len(edges) > issueDependencyGraphMaxEdges {
		edges, resp.Truncated = edges[:issueDependencyGraphMaxEdges], true
	}
	if len(edges) == 0 && len(working) == 0 {
		return resp, nil
	}
	rows, err := h.dependencyNodeRows(ctx, workspaceID, dependencyIssueIDs(edges), working)
	if err != nil {
		return resp, fmt.Errorf("list dependency nodes: %w", err)
	}
	resp.Nodes, resp.Edges = visibleDependencyGraph(rows, edges, working, h.getIssuePrefix(ctx, workspaceID), hidden)
	return resp, nil
}

// dependencyNodeRows reads the issues at the ends of the edges, the ones being
// worked on and the parents of those.
func (h *Handler) dependencyNodeRows(ctx context.Context, workspaceID pgtype.UUID, ends, working []pgtype.UUID) ([]db.ListIssueDependencyNodesRow, error) {
	rows, err := h.Queries.ListIssueDependencyNodes(ctx, db.ListIssueDependencyNodesParams{
		WorkspaceID: workspaceID,
		IssueIds:    append(ends, working...),
	})
	if err != nil {
		return nil, err
	}
	byID := make(map[pgtype.UUID]db.ListIssueDependencyNodesRow, len(rows))
	for _, row := range rows {
		byID[row.ID] = row
	}
	var parents []pgtype.UUID
	for _, id := range working {
		parent := byID[id].ParentIssueID
		if _, loaded := byID[parent]; parent.Valid && !loaded {
			parents = append(parents, parent)
		}
	}
	if len(parents) == 0 {
		return rows, nil
	}
	more, err := h.Queries.ListIssueDependencyNodes(ctx, db.ListIssueDependencyNodesParams{
		WorkspaceID: workspaceID,
		IssueIds:    parents,
	})
	if err != nil {
		return nil, err
	}
	// Two working sub-issues can share a parent; the query returns it once.
	return append(rows, more...), nil
}

func dependencyIssueIDs(edges []db.ListIssueDependencyEdgesRow) []pgtype.UUID {
	seen := make(map[pgtype.UUID]bool, len(edges)*2)
	ids := make([]pgtype.UUID, 0, len(edges)*2)
	for _, edge := range edges {
		for _, id := range [2]pgtype.UUID{edge.IssueID, edge.BlockerIssueID} {
			if !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	return ids
}

// visibleDependencyGraph drops the issues the reader cannot see, together with
// their edges. An unfinished hidden blocker is only counted on the visible
// issue that waits for it.
func visibleDependencyGraph(
	rows []db.ListIssueDependencyNodesRow,
	edges []db.ListIssueDependencyEdgesRow,
	working []pgtype.UUID,
	prefix string,
	hidden projectaccess.Hidden,
) ([]IssueDependencyNodeResponse, []IssueDependencyEdgeResponse) {
	all := make(map[pgtype.UUID]db.ListIssueDependencyNodesRow, len(rows))
	for _, row := range rows {
		all[row.ID] = row
	}
	visible := func(id pgtype.UUID) bool {
		row, ok := all[id]
		return ok && hidden.CanSeeProject(row.ProjectID)
	}

	hiddenBlockers := map[pgtype.UUID]int{}
	linked := map[pgtype.UUID]bool{}
	outEdges := make([]IssueDependencyEdgeResponse, 0, len(edges))
	for _, edge := range edges {
		if !visible(edge.IssueID) {
			continue
		}
		if !visible(edge.BlockerIssueID) {
			if blocker, ok := all[edge.BlockerIssueID]; ok && !blocker.Closed {
				hiddenBlockers[edge.IssueID]++
				linked[edge.IssueID] = true
			}
			continue
		}
		linked[edge.IssueID], linked[edge.BlockerIssueID] = true, true
		outEdges = append(outEdges, IssueDependencyEdgeResponse{
			IssueID:        uuidToString(edge.IssueID),
			BlockerIssueID: uuidToString(edge.BlockerIssueID),
			Via:            edge.Via,
		})
	}

	outEdges = append(outEdges, linkWorkingIssues(working, all, visible, linked)...)

	nodes := make([]IssueDependencyNodeResponse, 0, len(linked))
	for _, row := range rows {
		if linked[row.ID] {
			nodes = append(nodes, issueDependencyNode(row, prefix, hiddenBlockers[row.ID]))
		}
	}
	return nodes, outEdges
}

// linkWorkingIssues adds the issues being worked on, and their parents, to the
// ones to draw and returns the edges from each sub-issue to its parent.
func linkWorkingIssues(
	working []pgtype.UUID,
	rows map[pgtype.UUID]db.ListIssueDependencyNodesRow,
	visible func(pgtype.UUID) bool,
	linked map[pgtype.UUID]bool,
) []IssueDependencyEdgeResponse {
	var edges []IssueDependencyEdgeResponse
	seen := make(map[pgtype.UUID]bool, len(working))
	for _, id := range working {
		if seen[id] || !visible(id) {
			continue
		}
		seen[id], linked[id] = true, true
		parent := rows[id].ParentIssueID
		if parent.Valid && visible(parent) {
			linked[parent] = true
			edges = append(edges, IssueDependencyEdgeResponse{
				IssueID:        uuidToString(parent),
				BlockerIssueID: uuidToString(id),
				Via:            dependencyViaParent,
			})
		}
	}
	return edges
}

func issueDependencyNode(row db.ListIssueDependencyNodesRow, prefix string, hiddenBlockers int) IssueDependencyNodeResponse {
	return IssueDependencyNodeResponse{
		ID:                 uuidToString(row.ID),
		Identifier:         fmt.Sprintf("%s-%d", prefix, row.Number),
		Title:              row.Title,
		Status:             row.Status,
		Priority:           row.Priority,
		AssigneeType:       textToPtr(row.AssigneeType),
		AssigneeID:         uuidToPtr(row.AssigneeID),
		ProjectID:          uuidToPtr(row.ProjectID),
		ParentIssueID:      uuidToPtr(row.ParentIssueID),
		Stage:              int4ToPtr(row.Stage),
		Closed:             row.Closed,
		HiddenBlockerCount: hiddenBlockers,
	}
}
