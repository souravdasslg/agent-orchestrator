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
