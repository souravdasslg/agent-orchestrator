-- Fork addition (Plans).

-- name: InsertPlanvizRevision :exec
INSERT INTO planviz_revisions (conversation_id, provider_turn_id, revision, plan_json, recorded_at)
VALUES (?, ?, ?, ?, ?);

-- name: ListPlanvizRevisions :many
SELECT conversation_id, provider_turn_id, revision, plan_json, recorded_at
FROM planviz_revisions
WHERE conversation_id = ? AND provider_turn_id = ?
ORDER BY revision ASC;

-- name: LatestPlanvizRevision :one
SELECT conversation_id, provider_turn_id, revision, plan_json, recorded_at
FROM planviz_revisions
WHERE conversation_id = ? AND provider_turn_id = ?
ORDER BY revision DESC
LIMIT 1;

-- name: LatestPlanvizTurnForConversation :one
SELECT provider_turn_id
FROM planviz_revisions
WHERE conversation_id = ?
ORDER BY recorded_at DESC, revision DESC
LIMIT 1;

-- name: PlanvizConversationSessionID :one
SELECT session_id
FROM conversations
WHERE id = ?
LIMIT 1;

-- name: CountPlanvizRevisions :one
SELECT COUNT(*)
FROM planviz_revisions
WHERE conversation_id = ? AND provider_turn_id = ?;

-- name: FirstPlanvizRevision :one
SELECT revision
FROM planviz_revisions
WHERE conversation_id = ? AND provider_turn_id = ?
ORDER BY revision ASC
LIMIT 1;

-- name: CutoffPlanvizRevision :one
SELECT revision
FROM planviz_revisions
WHERE conversation_id = ? AND provider_turn_id = ?
ORDER BY revision DESC
LIMIT 1 OFFSET ?;

-- name: DeletePlanvizMiddleRevisions :exec
DELETE FROM planviz_revisions
WHERE conversation_id = ? AND provider_turn_id = ?
  AND revision > ? AND revision < ?;

-- name: InsertPlanvizCrewRevision :exec
INSERT INTO planviz_crew_revisions (crew_job_id, revision, plan_json, recorded_at)
VALUES (?, ?, ?, ?);

-- name: ListPlanvizCrewRevisions :many
SELECT crew_job_id, revision, plan_json, recorded_at
FROM planviz_crew_revisions
WHERE crew_job_id = ?
ORDER BY revision ASC;

-- name: LatestPlanvizCrewRevision :one
SELECT crew_job_id, revision, plan_json, recorded_at
FROM planviz_crew_revisions
WHERE crew_job_id = ?
ORDER BY revision DESC
LIMIT 1;

-- name: CountPlanvizCrewRevisions :one
SELECT COUNT(*)
FROM planviz_crew_revisions
WHERE crew_job_id = ?;

-- name: FirstPlanvizCrewRevision :one
SELECT revision
FROM planviz_crew_revisions
WHERE crew_job_id = ?
ORDER BY revision ASC
LIMIT 1;

-- name: CutoffPlanvizCrewRevision :one
SELECT revision
FROM planviz_crew_revisions
WHERE crew_job_id = ?
ORDER BY revision DESC
LIMIT 1 OFFSET ?;

-- name: DeletePlanvizCrewMiddleRevisions :exec
DELETE FROM planviz_crew_revisions
WHERE crew_job_id = ?
  AND revision > ? AND revision < ?;

-- name: ListLatestPlanvizSessionRevisions :many
SELECT
	c.id AS conversation_id,
	COALESCE(c.current_session_id, c.session_id) AS session_id,
	r.provider_turn_id,
	r.revision,
	r.plan_json,
	r.recorded_at,
	(SELECT MIN(r0.recorded_at)
	 FROM planviz_revisions r0
	 WHERE r0.conversation_id = r.conversation_id
	   AND r0.provider_turn_id = r.provider_turn_id) AS started_at
FROM planviz_revisions r
JOIN conversations c ON c.id = r.conversation_id
WHERE r.rowid IN (
	SELECT MAX(r2.rowid)
	FROM planviz_revisions r2
	GROUP BY r2.conversation_id
);

-- name: ListPlanvizPendingApprovals :many
SELECT
	c.id AS conversation_id,
	COALESCE(c.current_session_id, c.session_id) AS session_id,
	a.summary,
	a.detail_json,
	a.updated_at
FROM conversation_activities a
JOIN conversations c ON c.id = a.conversation_id
WHERE a.kind = 'approval' AND a.status = 'pending'
ORDER BY a.sequence DESC;

-- name: ListPlanvizOpenTurnConversations :many
SELECT DISTINCT conversation_id, provider_turn_id
FROM conversation_turns
WHERE state IN ('running', 'queued');
