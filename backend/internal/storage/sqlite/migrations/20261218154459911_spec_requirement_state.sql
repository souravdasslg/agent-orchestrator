-- +goose Up
-- Fork addition (Specs): requirement verification state and feature recheck flags.
CREATE TABLE spec_requirement_state (
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    feature_id     TEXT NOT NULL,
    requirement_id TEXT NOT NULL,
    state          TEXT NOT NULL CHECK (state IN ('unchecked', 'checked', 'recheck')),
    proof_plan_id  TEXT NOT NULL DEFAULT '',
    proof_step_id  TEXT NOT NULL DEFAULT '',
    proof_check_id TEXT NOT NULL DEFAULT '',
    proof_commit   TEXT NOT NULL DEFAULT '',
    recheck_reason TEXT NOT NULL DEFAULT '',
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (project_id, feature_id, requirement_id)
);
CREATE INDEX idx_spec_req_state_project ON spec_requirement_state (project_id, feature_id);

CREATE TABLE spec_feature_rechecks (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    feature_id TEXT NOT NULL,
    reason     TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, feature_id)
);

-- +goose Down
DROP TABLE IF EXISTS spec_feature_rechecks;
DROP TABLE IF EXISTS spec_requirement_state;
