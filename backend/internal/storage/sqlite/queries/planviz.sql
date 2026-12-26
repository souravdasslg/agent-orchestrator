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

-- name: PlanvizConversationSessionID :one
SELECT session_id
FROM conversations
WHERE id = ?
LIMIT 1;

-- name: PrunePlanvizRevisions :exec
DELETE FROM planviz_revisions
WHERE planviz_revisions.conversation_id = sqlc.arg(conversation_id)
  AND planviz_revisions.provider_turn_id = sqlc.arg(provider_turn_id)
  AND planviz_revisions.revision > (
      SELECT MIN(r1.revision)
      FROM planviz_revisions r1
      WHERE r1.conversation_id = sqlc.arg(conversation_id)
        AND r1.provider_turn_id = sqlc.arg(provider_turn_id)
  )
  AND planviz_revisions.revision NOT IN (
      SELECT r2.revision
      FROM planviz_revisions r2
      WHERE r2.conversation_id = sqlc.arg(conversation_id)
        AND r2.provider_turn_id = sqlc.arg(provider_turn_id)
      ORDER BY r2.revision DESC
      LIMIT sqlc.arg(keep_tail)
  );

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

-- name: PrunePlanvizCrewRevisions :exec
DELETE FROM planviz_crew_revisions
WHERE planviz_crew_revisions.crew_job_id = sqlc.arg(crew_job_id)
  AND planviz_crew_revisions.revision > (
      SELECT MIN(r1.revision)
      FROM planviz_crew_revisions r1
      WHERE r1.crew_job_id = sqlc.arg(crew_job_id)
  )
  AND planviz_crew_revisions.revision NOT IN (
      SELECT r2.revision
      FROM planviz_crew_revisions r2
      WHERE r2.crew_job_id = sqlc.arg(crew_job_id)
      ORDER BY r2.revision DESC
      LIMIT sqlc.arg(keep_tail)
  );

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

-- name: ListLatestPlanvizSessionRevisionsByProject :many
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
LEFT JOIN sessions s ON s.id = COALESCE(c.current_session_id, c.session_id)
WHERE COALESCE(c.project_id, s.project_id) = ?
  AND r.rowid IN (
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

-- name: ListSessionApprovalActivities :many
SELECT
	a.id,
	a.conversation_id,
	a.status,
	a.summary,
	a.detail_json,
	a.created_at,
	a.updated_at
FROM conversation_activities a
JOIN conversations c ON c.id = a.conversation_id
WHERE COALESCE(c.current_session_id, c.session_id) = ?
  AND a.kind = 'approval'
ORDER BY a.sequence DESC
LIMIT 20;

-- name: ListLatestTurnEnds :many
SELECT CAST(COALESCE(c.current_session_id, c.session_id) AS TEXT) AS session_id, CAST(MAX(t.completed_at) AS TEXT) AS ended_at
FROM conversation_turns t
JOIN conversations c ON c.id = t.conversation_id
WHERE t.completed_at IS NOT NULL AND t.conversation_id IN (
  SELECT id FROM conversations
  WHERE COALESCE(current_session_id, session_id) IN (SELECT CAST(value AS TEXT) FROM json_each(CAST(sqlc.arg(session_ids) AS TEXT)))
)
GROUP BY COALESCE(c.current_session_id, c.session_id);
