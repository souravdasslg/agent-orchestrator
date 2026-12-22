-- Fork addition (Plans): queries for structured plans and revision history.

-- name: UpsertStructuredPlan :exec
INSERT INTO planviz_plans (
    id, project_id, session_id, conversation_id, crew_job_id,
    title, why, state, revision, approved_revision, pending_change_revision,
    proposed_by, approved_at, finished_at, plan_json, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
    project_id = excluded.project_id,
    session_id = excluded.session_id,
    conversation_id = excluded.conversation_id,
    crew_job_id = excluded.crew_job_id,
    title = excluded.title,
    why = excluded.why,
    state = excluded.state,
    revision = excluded.revision,
    approved_revision = excluded.approved_revision,
    pending_change_revision = excluded.pending_change_revision,
    proposed_by = excluded.proposed_by,
    approved_at = excluded.approved_at,
    finished_at = excluded.finished_at,
    plan_json = excluded.plan_json,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at;

-- name: GetStructuredPlan :one
SELECT * FROM planviz_plans WHERE id = ? LIMIT 1;

-- name: GetStructuredPlanBySession :one
SELECT * FROM planviz_plans WHERE session_id = ? ORDER BY updated_at DESC LIMIT 1;

-- name: GetStructuredPlanByCrewJob :one
SELECT * FROM planviz_plans WHERE crew_job_id = ? ORDER BY updated_at DESC LIMIT 1;

-- name: ListStructuredPlans :many
SELECT * FROM planviz_plans
WHERE (sqlc.arg(project_id) = '' OR project_id = sqlc.arg(project_id))
ORDER BY updated_at DESC;

-- name: DeleteStructuredPlan :exec
DELETE FROM planviz_plans WHERE id = ?;

-- name: InsertStructuredPlanRevision :exec
INSERT INTO planviz_plan_revisions (plan_id, revision, state, plan_json, recorded_at)
VALUES (?, ?, ?, ?, ?);

-- name: ListStructuredPlanRevisions :many
SELECT * FROM planviz_plan_revisions WHERE plan_id = ? ORDER BY revision ASC;

-- name: GetStructuredPlanRevision :one
SELECT * FROM planviz_plan_revisions WHERE plan_id = ? AND revision = ? LIMIT 1;

-- name: LatestStructuredPlanRevision :one
SELECT * FROM planviz_plan_revisions WHERE plan_id = ? ORDER BY revision DESC LIMIT 1;

-- name: PruneStructuredPlanRevisions :exec
DELETE FROM planviz_plan_revisions
WHERE planviz_plan_revisions.plan_id = sqlc.arg(plan_id)
  AND planviz_plan_revisions.revision > (
      SELECT MIN(r1.revision)
      FROM planviz_plan_revisions r1
      WHERE r1.plan_id = sqlc.arg(plan_id)
  )
  AND planviz_plan_revisions.revision NOT IN (
      SELECT r2.revision
      FROM planviz_plan_revisions r2
      WHERE r2.plan_id = sqlc.arg(plan_id)
      ORDER BY r2.revision DESC
      LIMIT sqlc.arg(keep_tail)
  );
