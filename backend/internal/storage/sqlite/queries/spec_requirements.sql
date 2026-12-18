-- Fork addition (Specs): SQL queries for spec_requirement_state and spec_feature_rechecks.

-- name: UpsertSpecRequirementState :exec
INSERT INTO spec_requirement_state (
    project_id, feature_id, requirement_id, state,
    proof_plan_id, proof_step_id, proof_check_id, proof_commit, recheck_reason, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(project_id, feature_id, requirement_id) DO UPDATE SET
    state = excluded.state,
    proof_plan_id = CASE WHEN excluded.proof_plan_id != '' THEN excluded.proof_plan_id ELSE spec_requirement_state.proof_plan_id END,
    proof_step_id = CASE WHEN excluded.proof_step_id != '' THEN excluded.proof_step_id ELSE spec_requirement_state.proof_step_id END,
    proof_check_id = CASE WHEN excluded.proof_check_id != '' THEN excluded.proof_check_id ELSE spec_requirement_state.proof_check_id END,
    proof_commit = CASE WHEN excluded.proof_commit != '' THEN excluded.proof_commit ELSE spec_requirement_state.proof_commit END,
    recheck_reason = excluded.recheck_reason,
    updated_at = excluded.updated_at;

-- name: ListSpecRequirementStatesByProject :many
SELECT * FROM spec_requirement_state
WHERE project_id = ?
ORDER BY feature_id, requirement_id;

-- name: ListSpecRequirementStatesByFeature :many
SELECT * FROM spec_requirement_state
WHERE project_id = ? AND feature_id = ?
ORDER BY requirement_id;

-- name: UpsertSpecFeatureRecheck :exec
INSERT INTO spec_feature_rechecks (project_id, feature_id, reason, created_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(project_id, feature_id) DO UPDATE SET
    reason = excluded.reason,
    created_at = excluded.created_at;

-- name: DeleteSpecFeatureRecheck :exec
DELETE FROM spec_feature_rechecks
WHERE project_id = ? AND feature_id = ?;

-- name: ListSpecFeatureRechecks :many
SELECT * FROM spec_feature_rechecks
WHERE project_id = ?
ORDER BY feature_id;
