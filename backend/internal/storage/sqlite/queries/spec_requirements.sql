-- Fork addition (Specs): SQL queries for unified spec_requirement_state (requirement rows + feature-level rechecks where requirement_id = '').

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
WHERE project_id = ? AND requirement_id != ''
ORDER BY feature_id, requirement_id;

-- name: DeleteSpecFeatureRecheck :exec
DELETE FROM spec_requirement_state
WHERE project_id = ? AND feature_id = ? AND requirement_id = '';

-- name: ListSpecFeatureRechecks :many
SELECT project_id, feature_id, recheck_reason, updated_at FROM spec_requirement_state
WHERE project_id = ? AND requirement_id = ''
ORDER BY feature_id;

-- name: GetSpecCodeCheck :one
SELECT commit_sha FROM spec_code_checks WHERE project_id = ?;

-- name: SetSpecCodeCheck :exec
INSERT INTO spec_code_checks (project_id, commit_sha, updated_at) VALUES (?, ?, ?)
ON CONFLICT(project_id) DO UPDATE SET commit_sha = excluded.commit_sha, updated_at = excluded.updated_at;
