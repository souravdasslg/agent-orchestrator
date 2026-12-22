-- Fork addition (Crew). Queries for crew jobs, seats, room messages, and tasks.

-- name: InsertCrewJob :exec
INSERT INTO crew_jobs (
    id, project_id, title, title_source, input_text, input_links_json, phase, branch,
    plan_summary, plan_steps_json, pm_brief, approved_at,
    agent_msg_count, agent_msg_budget, latest_sequence,
    owner_session_id, pen_member_id, pen_queue_json, pr_url, pr_number, plan_splits_json,
    archived_at, paused_at, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: GetCrewJob :one
SELECT id, project_id, title, input_text, input_links_json, phase, branch,
       plan_summary, plan_steps_json, pm_brief, approved_at,
       agent_msg_count, agent_msg_budget, latest_sequence, created_at, updated_at,
       owner_session_id, pen_member_id, pen_queue_json, pr_url, pr_number, plan_splits_json,
       title_source, archived_at, paused_at
FROM crew_jobs
WHERE id = ?;

-- name: ListCrewJobsByProject :many
SELECT id, project_id, title, input_text, input_links_json, phase, branch,
       plan_summary, plan_steps_json, pm_brief, approved_at,
       agent_msg_count, agent_msg_budget, latest_sequence, created_at, updated_at,
       owner_session_id, pen_member_id, pen_queue_json, pr_url, pr_number, plan_splits_json,
       title_source, archived_at, paused_at
FROM crew_jobs
WHERE project_id = ?
ORDER BY created_at DESC, id DESC;

-- name: UpdateCrewJobTitle :exec
UPDATE crew_jobs
SET title = ?,
    title_source = ?,
    updated_at = ?
WHERE id = ?;

-- name: ApplyCrewJobGeneratedTitle :execrows
UPDATE crew_jobs
SET title = ?,
    title_source = ?,
    updated_at = ?
WHERE id = ?
  AND title_source <> 'user';

-- name: UpdateCrewJobArchivedAt :exec
UPDATE crew_jobs
SET archived_at = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobPausedAt :exec
UPDATE crew_jobs
SET paused_at = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobPlan :exec
UPDATE crew_jobs
SET phase = ?,
    plan_summary = ?,
    plan_steps_json = ?,
    pm_brief = ?,
    plan_splits_json = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobOwner :exec
UPDATE crew_jobs
SET owner_session_id = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobPen :exec
UPDATE crew_jobs
SET pen_member_id = ?,
    pen_queue_json = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobPR :exec
UPDATE crew_jobs
SET pr_url = ?,
    pr_number = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobBranch :execrows
UPDATE crew_jobs
SET branch = ?,
    updated_at = ?
WHERE id = ?
  AND branch = ?
  AND pr_url = '';

-- name: UpdateCrewJobApproval :execrows
UPDATE crew_jobs
SET phase = ?,
    approved_at = ?,
    updated_at = ?
WHERE id = ?
  AND phase = 'awaiting_approval';

-- name: UpdateCrewJobPhase :exec
UPDATE crew_jobs
SET phase = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpdateCrewJobMessageCounters :exec
UPDATE crew_jobs
SET latest_sequence = ?,
    agent_msg_count = ?,
    agent_msg_budget = ?,
    updated_at = ?
WHERE id = ?;

-- name: UpsertCrewJobSeat :exec
INSERT INTO crew_job_seats (
    job_id, member_id, position, session_id, standby,
    called_reason, done_note, completed_at,
    split_branch, split_worktree_path, split_merged,
    created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (job_id, member_id) DO UPDATE SET
    position = excluded.position,
    session_id = COALESCE(excluded.session_id, crew_job_seats.session_id),
    standby = excluded.standby,
    called_reason = CASE WHEN excluded.called_reason <> '' THEN excluded.called_reason ELSE crew_job_seats.called_reason END,
    done_note = CASE WHEN excluded.done_note <> '' THEN excluded.done_note ELSE crew_job_seats.done_note END,
    completed_at = CASE WHEN excluded.completed_at <> '' THEN excluded.completed_at ELSE crew_job_seats.completed_at END,
    split_branch = CASE WHEN excluded.split_branch <> '' THEN excluded.split_branch ELSE crew_job_seats.split_branch END,
    split_worktree_path = CASE WHEN excluded.split_worktree_path <> '' THEN excluded.split_worktree_path ELSE crew_job_seats.split_worktree_path END,
    split_merged = CASE WHEN excluded.split_merged <> 0 THEN excluded.split_merged ELSE crew_job_seats.split_merged END;

-- name: DeleteUnspawnedNonCoreSeatsByJob :exec
DELETE FROM crew_job_seats
WHERE job_id = sqlc.arg(job_id)
  AND (session_id IS NULL OR session_id = '')
  AND member_id NOT IN (sqlc.arg(captain_id), sqlc.arg(pm_id));

-- name: ClearCrewJobSeatCompletedAt :exec
UPDATE crew_job_seats
SET completed_at = ''
WHERE job_id = ?
  AND member_id = ?;

-- name: ListCrewJobSeats :many
SELECT job_id, member_id, position, session_id, standby,
       called_reason, done_note, completed_at, created_at,
       split_branch, split_worktree_path, split_merged
FROM crew_job_seats
WHERE job_id = ?
ORDER BY position ASC, created_at ASC;

-- name: ListCrewJobSeatsByProject :many
SELECT s.job_id, s.member_id, s.position, s.session_id, s.standby,
       s.called_reason, s.done_note, s.completed_at, s.created_at,
       s.split_branch, s.split_worktree_path, s.split_merged
FROM crew_job_seats s
JOIN crew_jobs j ON j.id = s.job_id
WHERE j.project_id = ?
ORDER BY s.job_id ASC, s.position ASC, s.created_at ASC;

-- name: GetCrewJobSeatBySession :one
SELECT job_id, member_id, position, session_id, standby,
       called_reason, done_note, completed_at, created_at,
       split_branch, split_worktree_path, split_merged
FROM crew_job_seats
WHERE session_id = ?;

-- name: NextCrewMessageSequence :one
SELECT CAST(COALESCE(MAX(sequence), 0) + 1 AS INTEGER) AS next_seq
FROM crew_messages
WHERE job_id = ?;

-- name: InsertCrewMessage :exec
INSERT INTO crew_messages (
    id, job_id, sequence, author_kind, author_id, kind, text,
    mentions_json, handoff_to_id, handoff_task_id, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: GetCrewMessage :one
SELECT id, job_id, sequence, author_kind, author_id, kind, text,
       mentions_json, handoff_to_id, handoff_task_id, created_at
FROM crew_messages
WHERE id = ?;

-- name: ListCrewMessagesAfter :many
SELECT id, job_id, sequence, author_kind, author_id, kind, text,
       mentions_json, handoff_to_id, handoff_task_id, created_at
FROM crew_messages
WHERE job_id = ? AND sequence > ?
ORDER BY sequence ASC;

-- name: ListRecentCrewMessagesByAuthor :many
SELECT id, job_id, sequence, author_kind, author_id, kind, text,
       mentions_json, handoff_to_id, handoff_task_id, created_at
FROM crew_messages
WHERE job_id = ? AND author_kind = ? AND author_id = ? AND created_at >= ?
ORDER BY sequence DESC;

-- name: UpsertCrewTask :exec
INSERT INTO crew_tasks (
    id, job_id, position, title, assignee_id, state, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (job_id, id) DO UPDATE SET
    title = excluded.title,
    assignee_id = excluded.assignee_id,
    state = excluded.state,
    updated_at = excluded.updated_at;

-- name: DeleteCrewTasksByJob :exec
DELETE FROM crew_tasks
WHERE job_id = ?;

-- name: ListCrewTasks :many
SELECT id, job_id, position, title, assignee_id, state, updated_at
FROM crew_tasks
WHERE job_id = ?
ORDER BY position ASC, updated_at ASC;

-- name: ListCrewTasksByProject :many
SELECT t.id, t.job_id, t.position, t.title, t.assignee_id, t.state, t.updated_at
FROM crew_tasks t
JOIN crew_jobs j ON j.id = t.job_id
WHERE j.project_id = ?
ORDER BY t.job_id ASC, t.position ASC, t.updated_at ASC;

-- name: GetCrewTask :one
SELECT id, job_id, position, title, assignee_id, state, updated_at
FROM crew_tasks
WHERE job_id = ? AND id = ?;

-- name: NextCrewTaskPosition :one
SELECT CAST(COALESCE(MAX(position), -1) + 1 AS INTEGER) AS next_pos
FROM crew_tasks
WHERE job_id = ?;

-- name: CountSessionTurnsInterruptedSince :one
SELECT COUNT(*) FROM conversation_turns
WHERE handled_by_session_id = sqlc.arg(handled_by_session_id)
  AND state = 'interrupted'
  AND requested_at < sqlc.arg(at)
  AND completed_at >= sqlc.arg(completed_at);

-- name: UpdateQueuedCrewNoticeMessage :execrows
UPDATE conversation_messages
SET text = sqlc.arg(text),
    revision = revision + 1
WHERE conversation_messages.conversation_id = sqlc.arg(conversation_id)
  AND conversation_messages.turn_id = sqlc.arg(turn_id)
  AND conversation_messages.role = 'user'
  AND conversation_messages.origin = 'automation'
  AND EXISTS (
      SELECT 1 FROM conversation_turns
      WHERE conversation_turns.id = sqlc.arg(turn_id)
        AND conversation_turns.conversation_id = sqlc.arg(conversation_id)
        AND conversation_turns.state = 'queued'
        AND conversation_turns.promotion_started_at IS NULL
  );

-- name: UpsertConversationObservedModel :exec
INSERT INTO conversation_observed_models (
    conversation_id, session_id, model, effort, observed_at
) VALUES (
    sqlc.arg(conversation_id), sqlc.arg(session_id), sqlc.arg(model), sqlc.arg(effort), sqlc.arg(observed_at)
)
ON CONFLICT (conversation_id) DO UPDATE SET
    session_id = CASE WHEN excluded.session_id <> '' THEN excluded.session_id ELSE conversation_observed_models.session_id END,
    model = CASE WHEN excluded.model <> '' THEN excluded.model ELSE conversation_observed_models.model END,
    effort = CASE WHEN excluded.effort <> '' THEN excluded.effort ELSE conversation_observed_models.effort END,
    observed_at = excluded.observed_at
WHERE excluded.observed_at >= conversation_observed_models.observed_at;

-- name: GetConversationObservedModel :one
SELECT conversation_id, session_id, model, effort, observed_at
FROM conversation_observed_models
WHERE conversation_id = ?;

-- name: ListProjectSessionModelFacts :many
SELECT
    s.id AS session_id,
    CAST(COALESCE(c.model, '') AS TEXT) AS configured_model,
    CAST(COALESCE(c.reasoning_effort, '') AS TEXT) AS configured_effort,
    CAST(COALESCE(c.model_reroute_json, '') AS TEXT) AS model_reroute_json,
    CAST(COALESCE(o.model, '') AS TEXT) AS observed_model,
    CAST(COALESCE(o.effort, '') AS TEXT) AS observed_effort,
    CAST(COALESCE(o.observed_at, '') AS TEXT) AS observed_at,
    CAST(COALESCE((
        SELECT e.model_id
        FROM model_usage_events e
        JOIN usage_bindings b ON b.id = e.binding_id
        WHERE b.session_id = s.id
        ORDER BY e.id DESC
        LIMIT 1
    ), '') AS TEXT) AS usage_model
FROM sessions s
LEFT JOIN conversations c ON c.id = (
    SELECT c2.id FROM conversations c2
    WHERE c2.current_session_id = s.id
    ORDER BY c2.scope = 'project' DESC, c2.created_at DESC, c2.id DESC
    LIMIT 1
)
LEFT JOIN conversation_observed_models o ON o.conversation_id = c.id
WHERE s.project_id = ?;
