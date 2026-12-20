-- Fork addition (Plans): time-window evidence queries for structured plan steps.

-- name: ListSessionCommandActivitiesInWindow :many
SELECT
	a.id,
	a.conversation_id,
	a.status,
	a.summary,
	a.detail_json,
	a.command_output,
	a.created_at,
	a.updated_at
FROM conversation_activities a
JOIN conversations c ON c.id = a.conversation_id
WHERE COALESCE(c.current_session_id, c.session_id) = sqlc.arg(session_id)
  AND a.kind = 'command'
  AND substr(replace(CAST(a.created_at AS TEXT), 'T', ' '), 1, 19) >= CAST(sqlc.arg(since_iso) AS TEXT)
  AND substr(replace(CAST(a.created_at AS TEXT), 'T', ' '), 1, 19) <= CAST(sqlc.arg(until_iso) AS TEXT)
ORDER BY a.created_at DESC
LIMIT sqlc.arg(max_rows);

-- name: ListSessionTurnDiffsInWindow :many
SELECT
	t.id,
	t.requested_at,
	t.completed_at,
	t.diff_json
FROM conversation_turns t
JOIN conversations c ON c.id = t.conversation_id
WHERE COALESCE(c.current_session_id, c.session_id) = sqlc.arg(session_id)
  AND t.diff_json != ''
  AND t.diff_json != '{}'
  AND substr(replace(CAST(t.requested_at AS TEXT), 'T', ' '), 1, 19) <= CAST(sqlc.arg(until_iso) AS TEXT)
  AND substr(replace(CAST(COALESCE(t.completed_at, t.requested_at) AS TEXT), 'T', ' '), 1, 19) >= CAST(sqlc.arg(since_iso) AS TEXT)
ORDER BY t.requested_at DESC
LIMIT sqlc.arg(max_rows);

-- name: SumSessionUsageCostInWindow :one
SELECT
	CAST(COALESCE(SUM(e.estimated_cost_nanos), 0) AS INTEGER) AS total_cost_nanos,
	CAST(COALESCE(SUM(e.input_tokens), 0) AS INTEGER) AS total_input_tokens,
	CAST(COALESCE(SUM(e.output_tokens), 0) AS INTEGER) AS total_output_tokens
FROM model_usage_events e
JOIN usage_bindings b ON b.id = e.binding_id
WHERE b.session_id = sqlc.arg(session_id)
  AND e.created_at IS NOT NULL
  AND substr(replace(CAST(e.created_at AS TEXT), 'T', ' '), 1, 19) >= CAST(sqlc.arg(since_iso) AS TEXT)
  AND substr(replace(CAST(e.created_at AS TEXT), 'T', ' '), 1, 19) <= CAST(sqlc.arg(until_iso) AS TEXT);

-- name: ListPRChecksForSessionHead :many
SELECT
	pc.pr_url,
	pc.name,
	pc.commit_hash,
	pc.status,
	pc.conclusion,
	pc.url,
	pc.created_at,
	p.head_sha
FROM pr_checks pc
JOIN pr p ON p.url = pc.pr_url
WHERE p.session_id = sqlc.arg(session_id)
  AND (p.head_sha = '' OR pc.commit_hash = p.head_sha)
ORDER BY pc.created_at DESC;

-- name: ListPRDetailsForSession :many
SELECT
	pd.pr_url,
	pd.commits
FROM pr_details pd
JOIN pr p ON p.url = pd.pr_url
WHERE p.session_id = sqlc.arg(session_id)
ORDER BY pd.pr_url DESC
LIMIT 20;
