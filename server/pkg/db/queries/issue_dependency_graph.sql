-- name: ListIssueDependencyEdges :many
-- The waits of a workspace: manual blockers and earlier stages of the same
-- parent. A finished issue waits for nothing anymore, so its waits are only
-- returned with include_closed: history would otherwise crowd out open work.
-- The handler asks for one row past its limit to detect truncation.
SELECT b.issue_id,b.blocker_issue_id,b.via
FROM effective_issue_blocker b
JOIN issue i ON i.id = b.issue_id AND i.workspace_id = b.workspace_id
WHERE b.workspace_id = sqlc.arg('workspace_id')
 AND (sqlc.arg('include_closed')::boolean OR NOT (i.status IN ('done','cancelled') OR EXISTS(SELECT 1 FROM issue_status s WHERE s.workspace_id=i.workspace_id AND s.key=i.status AND s.category IN ('done','closed'))))
ORDER BY b.issue_id,b.blocker_issue_id
LIMIT sqlc.arg('row_limit');

-- name: ListIssueDependencyNodes :many
-- The issues at both ends of those edges. closed matches what the blocker
-- lists report: the done or closed category.
SELECT i.id,i.number,i.title,i.status,i.priority,i.assignee_type,i.assignee_id,i.project_id,i.parent_issue_id,i.stage,
 (i.status IN ('done','cancelled') OR EXISTS(SELECT 1 FROM issue_status s WHERE s.workspace_id=i.workspace_id AND s.key=i.status AND s.category IN ('done','closed')))::boolean AS closed
FROM issue i
WHERE i.workspace_id = sqlc.arg('workspace_id') AND i.id = ANY(sqlc.arg('issue_ids')::uuid[])
ORDER BY i.number;
