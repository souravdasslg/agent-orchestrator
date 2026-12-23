-- Fork addition (Specs): SQL queries for spec_proposals.

-- name: InsertSpecProposal :exec
INSERT INTO spec_proposals (
    id, project_id, feature_id, rel_path, kind, base_hash, new_text,
    summary, reason, proposed_by, plan_id, state, decision_note,
    created_at, updated_at, decided_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: GetSpecProposal :one
SELECT * FROM spec_proposals WHERE id = ? LIMIT 1;

-- name: ListSpecProposalsByProject :many
SELECT * FROM spec_proposals
WHERE project_id = ?
  AND (sqlc.arg(state_filter) = '' OR state = sqlc.arg(state_filter))
ORDER BY created_at DESC;

-- name: ListSpecProposalsByPlan :many
SELECT * FROM spec_proposals
WHERE plan_id = ?
ORDER BY created_at ASC;

-- name: DecidePendingSpecProposal :execrows
UPDATE spec_proposals
SET state = sqlc.arg(state), decision_note = sqlc.arg(decision_note), updated_at = sqlc.arg(decided_at), decided_at = sqlc.arg(decided_at)
WHERE id = sqlc.arg(id) AND state = 'pending';

-- name: SupersedePendingPlanProposals :exec
UPDATE spec_proposals
SET state = 'superseded', updated_at = ?
WHERE plan_id = ? AND state = 'pending';

-- name: SupersedeEarlierSpecProposals :exec
UPDATE spec_proposals
SET state = 'superseded', updated_at = ?
WHERE project_id = ? AND feature_id = ? AND proposed_by = ? AND COALESCE(plan_id, '') = CAST(sqlc.arg(plan_id) AS TEXT) AND state = 'pending';
