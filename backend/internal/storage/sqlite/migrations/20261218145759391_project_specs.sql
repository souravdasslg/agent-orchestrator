-- +goose Up
-- Fork addition (Specs): monotonic ID high-water marks, proposals, and unified verification/recheck state.
CREATE TABLE spec_ids (
    project_id                  TEXT    PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    highest_feature_num         INTEGER NOT NULL DEFAULT 0,
    highest_req_by_feature_json TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(highest_req_by_feature_json)),
    updated_at                  TEXT    NOT NULL
);

CREATE TABLE spec_proposals (
    id            TEXT PRIMARY KEY,
    project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    feature_id    TEXT NOT NULL,
    rel_path      TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('new', 'edit')),
    base_hash     TEXT NOT NULL DEFAULT '',
    new_text      TEXT NOT NULL,
    summary       TEXT NOT NULL DEFAULT '',
    reason        TEXT NOT NULL DEFAULT '',
    proposed_by   TEXT NOT NULL DEFAULT '',
    plan_id       TEXT REFERENCES planviz_plans(id) ON DELETE CASCADE,
    state         TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'rejected', 'superseded')),
    decision_note TEXT NOT NULL DEFAULT '',
    commit_sha    TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    decided_at    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_spec_proposals_project_state ON spec_proposals (project_id, state, created_at DESC);
CREATE INDEX idx_spec_proposals_plan ON spec_proposals (plan_id);

-- requirement_id = '' encodes a feature-level recheck flag; non-empty encodes a requirement verification row.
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

-- +goose Down
DROP TABLE IF EXISTS spec_requirement_state;
DROP TABLE IF EXISTS spec_proposals;
DROP TABLE IF EXISTS spec_ids;
