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

// IssueDependencyNodeResponse is an issue that waits for another or is waited
// for.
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

// IssueDependencyEdgeResponse says that IssueID waits for BlockerIssueID.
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
// finished issues are included only with include_closed=true.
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
	resp, err := h.buildIssueDependencyGraph(r.Context(), wsUUID, hidden, includeClosed)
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

func (h *Handler) buildIssueDependencyGraph(ctx context.Context, workspaceID pgtype.UUID, hidden projectaccess.Hidden, includeClosed bool) (IssueDependencyGraphResponse, error) {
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
	if len(edges) == 0 {
		return resp, nil
	}
	rows, err := h.Queries.ListIssueDependencyNodes(ctx, db.ListIssueDependencyNodesParams{
		WorkspaceID: workspaceID,
		IssueIds:    dependencyIssueIDs(edges),
	})
	if err != nil {
		return resp, fmt.Errorf("list dependency nodes: %w", err)
	}
	resp.Nodes, resp.Edges = visibleDependencyGraph(rows, edges, h.getIssuePrefix(ctx, workspaceID), hidden)
	return resp, nil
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

	nodes := make([]IssueDependencyNodeResponse, 0, len(linked))
	for _, row := range rows {
		if linked[row.ID] {
			nodes = append(nodes, issueDependencyNode(row, prefix, hiddenBlockers[row.ID]))
		}
	}
	return nodes, outEdges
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
