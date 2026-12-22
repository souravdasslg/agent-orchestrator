-- +goose Up
-- Drop these views before a migration that rebuilds a table they read, and create them again after it.
-- A fork shares its source's crew_seats job, so only the session seated on the job counts.
CREATE VIEW crew_member_sessions AS
SELECT s.session_id, s.member_id, j.id AS job_id, j.project_id, j.phase, j.paused_at, j.pen_member_id
FROM crew_seats s
JOIN crew_jobs j ON j.id = s.job_id
WHERE j.phase NOT IN ('done', 'cancelled')
  AND NOT EXISTS (
      SELECT 1 FROM crew_job_seats seated
      WHERE seated.job_id = s.job_id
        AND seated.member_id = s.member_id
        AND seated.session_id <> s.session_id
  );

-- Sessions paused or behind another member's pen. A default crew is not saved, so its readers count too.
CREATE VIEW crew_held_sessions AS
SELECT s.session_id, s.job_id, s.project_id
FROM crew_member_sessions s
WHERE s.paused_at IS NOT NULL
   OR (s.phase = 'running'
       AND s.pen_member_id NOT IN ('', s.member_id)
       AND NOT EXISTS (
           SELECT 1 FROM crew_job_seats seated
           WHERE seated.job_id = s.job_id AND seated.member_id = s.member_id AND seated.split_branch <> '')
       AND NOT EXISTS (
           SELECT 1 FROM crew_members m
           WHERE m.project_id = s.project_id AND m.member_id = s.member_id AND m.access = 'reads'));

ALTER TABLE crew_job_seats ADD COLUMN stopped_by_pause INTEGER NOT NULL DEFAULT 0;

DROP INDEX idx_conversation_observed_models_session;
ALTER TABLE conversation_observed_models DROP COLUMN session_id;

-- +goose Down
ALTER TABLE conversation_observed_models ADD COLUMN session_id TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_conversation_observed_models_session
    ON conversation_observed_models (session_id)
    WHERE session_id <> '';
DROP VIEW crew_held_sessions;
DROP VIEW crew_member_sessions;
ALTER TABLE crew_job_seats DROP COLUMN stopped_by_pause;
