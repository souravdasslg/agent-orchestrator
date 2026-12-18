-- +goose Up
-- Fork addition (Specs): agent spec proposals (standalone mid-run changes and plan-linked drafts).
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

-- +goose Down
DROP TABLE IF EXISTS spec_proposals;
