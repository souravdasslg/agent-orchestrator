-- Fork addition (Specs): SQL queries for runs in which agents write a project's specs.

-- name: InsertSpecRun :exec
INSERT INTO spec_runs (id, project_id, kind, state, harness, max_agents, files_found, base_feature_num, created_at, updated_at)
VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?);

-- name: GetSpecRun :one
SELECT * FROM spec_runs WHERE id = ?;

-- name: GetOpenSpecRun :one
SELECT * FROM spec_runs WHERE project_id = ? AND state NOT IN ('kept', 'discarded') LIMIT 1;

-- name: ListRunningSpecRuns :many
SELECT * FROM spec_runs WHERE state = 'running' ORDER BY created_at;

-- name: SetSpecRunState :exec
UPDATE spec_runs SET state = ?, error = ?, updated_at = ? WHERE id = ?;

-- name: InsertSpecRunAgent :exec
INSERT INTO spec_run_agents (session_id, run_id, name, position, state) VALUES (?, ?, ?, ?, 'working');

-- name: SetSpecRunAgentState :exec
UPDATE spec_run_agents SET state = ? WHERE session_id = ?;

-- name: ListSpecRunAgents :many
SELECT * FROM spec_run_agents WHERE run_id = ? ORDER BY position;

-- name: GetSpecRunAgent :one
SELECT * FROM spec_run_agents WHERE session_id = ?;

-- name: UpsertSpecRunFeature :exec
INSERT INTO spec_run_features (run_id, feature_id, position, title, area, rel_path, hints_json, state, session_id, losses, rules, content, base_hash)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (run_id, feature_id) DO UPDATE SET
    state = excluded.state,
    session_id = excluded.session_id,
    losses = excluded.losses,
    rules = excluded.rules,
    content = excluded.content;

-- name: ListSpecRunFeatures :many
SELECT * FROM spec_run_features WHERE run_id = ? ORDER BY position;

-- name: ListSpecRunProgress :many
SELECT feature_id, title, area, state, rules FROM spec_run_features WHERE run_id = ? ORDER BY position;

-- name: InsertSpecRunEvent :exec
INSERT INTO spec_run_events (run_id, seq, event_json) VALUES (?, ?, ?);

-- name: ListSpecRunEvents :many
SELECT seq, event_json FROM spec_run_events WHERE run_id = ? AND seq > ? ORDER BY seq;

-- name: ListSpecRunFilesRead :many
SELECT DISTINCT CAST(json_extract(event_json, '$.path') AS TEXT) FROM spec_run_events
WHERE run_id = ? AND json_extract(event_json, '$.type') = 'fileRead';

-- name: LatestSpecRunEvent :one
SELECT CAST(COALESCE(MAX(seq), 0) AS INTEGER) FROM spec_run_events WHERE run_id = ?;

-- name: DeleteSpecRunEvents :exec
DELETE FROM spec_run_events WHERE run_id = ?;

-- name: DeleteSpecRunFeatures :exec
DELETE FROM spec_run_features WHERE run_id = ?;

-- name: ReleaseSpecFeatureIDs :exec
UPDATE spec_ids SET highest_feature_num = sqlc.arg(base)
WHERE project_id = sqlc.arg(project_id) AND highest_feature_num = sqlc.arg(reserved) AND sqlc.arg(base) < sqlc.arg(reserved);

-- name: SpecRunSessionState :one
SELECT s.is_terminated, s.activity_state, s.provision_state, s.provision_error, s.workspace_path,
       CAST(COALESCE(c.id, '') AS TEXT)                      AS conversation_id,
       CAST(COALESCE(c.usage_total_tokens, 0) AS INTEGER)    AS tokens,
       c.usage_cost                                          AS cost
FROM sessions s
LEFT JOIN conversations c ON c.session_id = s.id
WHERE s.id = ?;

-- name: SpecRunLatestTurn :one
SELECT id, state, error_message, failure_code, usage_limit_resets_at, usage_limit_auto_resume
FROM conversation_turns
WHERE conversation_id = ? AND rolled_back_at IS NULL
ORDER BY requested_at DESC, rowid DESC
LIMIT 1;

-- name: ListSpecRunMessages :many
SELECT text FROM conversation_messages
WHERE conversation_id = ? AND role = 'assistant'
ORDER BY sequence DESC
LIMIT 40;
