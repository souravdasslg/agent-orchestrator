-- +goose Up
-- Fork addition (Specs): the commit of the default branch up to which changed files were compared with the rules that name them.
CREATE TABLE spec_code_checks (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    commit_sha TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
-- Deleting a project looks its runs up by project, whatever their state.
CREATE INDEX idx_spec_runs_project ON spec_runs (project_id);

-- +goose Down
DROP INDEX IF EXISTS idx_spec_runs_project;
DROP TABLE IF EXISTS spec_code_checks;
