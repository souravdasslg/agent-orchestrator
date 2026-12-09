-- +goose Up
-- Fork addition (Crew Phase 4): shared-checkout owner session, pen & wait
-- queue, job single-PR metadata, and opt-in parallel split worktree tracking.
-- Note: crew_jobs_cdc_update and crew_job_seats_cdc_update from Phase 3 already
-- fire on every UPDATE of these tables and emit 'crew_updated'.

ALTER TABLE crew_jobs ADD COLUMN owner_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;
ALTER TABLE crew_jobs ADD COLUMN pen_member_id    TEXT NOT NULL DEFAULT '';
ALTER TABLE crew_jobs ADD COLUMN pen_queue_json   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(pen_queue_json));
ALTER TABLE crew_jobs ADD COLUMN pr_url           TEXT NOT NULL DEFAULT '';
ALTER TABLE crew_jobs ADD COLUMN pr_number        INTEGER NOT NULL DEFAULT 0;
ALTER TABLE crew_jobs ADD COLUMN plan_splits_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(plan_splits_json));

ALTER TABLE crew_job_seats ADD COLUMN split_branch        TEXT NOT NULL DEFAULT '';
ALTER TABLE crew_job_seats ADD COLUMN split_worktree_path TEXT NOT NULL DEFAULT '';
ALTER TABLE crew_job_seats ADD COLUMN split_merged        INTEGER NOT NULL DEFAULT 0 CHECK (split_merged IN (0, 1));

CREATE INDEX idx_crew_jobs_owner_session_id ON crew_jobs(owner_session_id) WHERE owner_session_id IS NOT NULL;

-- +goose Down
