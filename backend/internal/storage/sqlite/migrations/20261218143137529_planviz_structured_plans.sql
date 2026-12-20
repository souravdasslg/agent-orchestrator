-- +goose Up
-- Fork addition (Plans): structured plan model with features, steps, checks, and revision history.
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
    created_at              TEXT    NOT NULL,
    updated_at              TEXT    NOT NULL
);
CREATE INDEX idx_planviz_plans_project ON planviz_plans (project_id, updated_at DESC);
CREATE INDEX idx_planviz_plans_session ON planviz_plans (session_id);
CREATE INDEX idx_planviz_plans_conversation ON planviz_plans (conversation_id);
CREATE INDEX idx_planviz_plans_crew_job ON planviz_plans (crew_job_id);

CREATE TABLE planviz_plan_features (
    plan_id    TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    feature_id TEXT    NOT NULL,
    position   INTEGER NOT NULL,
    relation   TEXT    NOT NULL CHECK (relation IN ('adds', 'changes')),
    draft      TEXT    NOT NULL DEFAULT '',
    area       TEXT    NOT NULL DEFAULT '',
    slug       TEXT    NOT NULL DEFAULT '',
    path       TEXT    NOT NULL DEFAULT '',
    PRIMARY KEY (plan_id, feature_id)
);

CREATE TABLE planviz_plan_steps (
    plan_id                  TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    step_id                  TEXT    NOT NULL,
    position                 INTEGER NOT NULL,
    title                    TEXT    NOT NULL,
    owner                    TEXT    NOT NULL DEFAULT '',
    needs_json               TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(needs_json)),
    requirements_json        TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(requirements_json)),
    state                    TEXT    NOT NULL CHECK (state IN ('pending', 'running', 'ran', 'checked', 'failed', 'blocked', 'accepted')),
    started_at               TEXT    NOT NULL DEFAULT '',
    ran_at                   TEXT    NOT NULL DEFAULT '',
    checked_at               TEXT    NOT NULL DEFAULT '',
    time_from_first_activity INTEGER NOT NULL DEFAULT 0 CHECK (time_from_first_activity IN (0, 1)),
    tries                    INTEGER NOT NULL DEFAULT 1,
    note                     TEXT    NOT NULL DEFAULT '',
    PRIMARY KEY (plan_id, step_id)
);
CREATE INDEX idx_planviz_plan_steps_pos ON planviz_plan_steps (plan_id, position);

CREATE TABLE planviz_plan_checks (
    id            TEXT    PRIMARY KEY,
    plan_id       TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    step_id       TEXT    NOT NULL,
    position      INTEGER NOT NULL,
    text          TEXT    NOT NULL,
    requirement   TEXT    NOT NULL DEFAULT '',
    limit_text    TEXT    NOT NULL DEFAULT '',
    kind          TEXT    NOT NULL CHECK (kind IN ('command', 'ci', 'manual', 'review')),
    proof         TEXT    NOT NULL DEFAULT '',
    state         TEXT    NOT NULL CHECK (state IN ('pending', 'ran', 'checked', 'failed', 'accepted')),
    evidence_json TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_json)),
    decided_by    TEXT    NOT NULL DEFAULT '',
    decided_at    TEXT    NOT NULL DEFAULT '',
    FOREIGN KEY (plan_id, step_id) REFERENCES planviz_plan_steps(plan_id, step_id) ON DELETE CASCADE
);
CREATE INDEX idx_planviz_plan_checks_step ON planviz_plan_checks (plan_id, step_id, position);

CREATE TABLE planviz_plan_revisions (
    plan_id     TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    revision    INTEGER NOT NULL,
    state       TEXT    NOT NULL CHECK (state IN ('proposed', 'approved', 'change_proposed')),
    plan_json   TEXT    NOT NULL CHECK (json_valid(plan_json)),
    recorded_at TEXT    NOT NULL,
    PRIMARY KEY (plan_id, revision)
);

-- +goose Down
DROP TABLE IF EXISTS planviz_plan_revisions;
DROP TABLE IF EXISTS planviz_plan_checks;
DROP TABLE IF EXISTS planviz_plan_steps;
DROP TABLE IF EXISTS planviz_plan_features;
DROP TABLE IF EXISTS planviz_plans;
