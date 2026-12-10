-- +goose Up
-- Fork addition (Crew): automatic title provenance and archive timestamp on crew jobs.
-- Existing jobs get title_source = 'input' and archived_at NULL.
-- crew_jobs_cdc_update already fires on every UPDATE and emits 'crew_updated'.

ALTER TABLE crew_jobs ADD COLUMN title_source TEXT NOT NULL DEFAULT 'input' CHECK (title_source IN ('pending', 'input', 'named', 'user'));
ALTER TABLE crew_jobs ADD COLUMN archived_at  TEXT;

-- +goose Down
