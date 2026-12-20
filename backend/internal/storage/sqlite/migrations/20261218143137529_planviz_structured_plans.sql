-- +goose Up
-- Fork addition (Plans): structured plan model (single JSON payload + revision history + reviews).
CREATE TABLE planviz_plans (
    id                      TEXT    PRIMARY KEY,
    project_id              TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    session_id              TEXT    REFERENCES sessions(id) ON DELETE CASCADE,
    conversation_id         TEXT    REFERENCES conversations(id) ON DELETE CASCADE,
    crew_job_id             TEXT    REFERENCES crew_jobs(id) ON DELETE CASCADE,
    title                   TEXT    NOT NULL,
    why                     TEXT    NOT NULL DEFAULT '',
    state                   TEXT    NOT NULL CHECK (state IN ('proposed', 'approved', 'running', 'finished', 'cancelled')),
    revision                INTEGER NOT NULL DEFAULT 1,
    approved_revision       INTEGER NOT NULL DEFAULT 0,
    pending_change_revision INTEGER NOT NULL DEFAULT 0,
    proposed_by             TEXT    NOT NULL DEFAULT '',
    approved_at             TEXT    NOT NULL DEFAULT '',
    finished_at             TEXT    NOT NULL DEFAULT '',
    plan_json               TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(plan_json)),
    created_at              TEXT    NOT NULL,
    updated_at              TEXT    NOT NULL
);
CREATE INDEX idx_planviz_plans_project ON planviz_plans (project_id, updated_at DESC);
CREATE INDEX idx_planviz_plans_session ON planviz_plans (session_id);
CREATE INDEX idx_planviz_plans_conversation ON planviz_plans (conversation_id);
CREATE INDEX idx_planviz_plans_crew_job ON planviz_plans (crew_job_id);

CREATE TABLE planviz_plan_revisions (
    plan_id     TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    revision    INTEGER NOT NULL,
    state       TEXT    NOT NULL CHECK (state IN ('proposed', 'approved', 'change_proposed')),
    plan_json   TEXT    NOT NULL CHECK (json_valid(plan_json)),
    recorded_at TEXT    NOT NULL,
    PRIMARY KEY (plan_id, revision)
);

CREATE TABLE planviz_plan_reviews (
    id                  TEXT    PRIMARY KEY,
    plan_id             TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    approved_revision   INTEGER NOT NULL,
    harness             TEXT    NOT NULL DEFAULT '',
    reviewer_session_id TEXT    NOT NULL DEFAULT '',
    status              TEXT    NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    verdict             TEXT    NOT NULL DEFAULT '' CHECK (verdict IN ('', 'matches', 'differs')),
    summary             TEXT    NOT NULL DEFAULT '',
    notes_json          TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(notes_json)),
    created_at          TEXT    NOT NULL,
    started_at          TEXT    NOT NULL DEFAULT '',
    ended_at            TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_planviz_plan_reviews_plan ON planviz_plan_reviews (plan_id, created_at DESC);

-- +goose Down
DROP TABLE IF EXISTS planviz_plan_reviews;
DROP TABLE IF EXISTS planviz_plan_revisions;
DROP TABLE IF EXISTS planviz_plans;
