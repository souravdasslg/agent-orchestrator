-- +goose Up
-- Fork addition (Plans): per-revision snapshots for AO session plans and crew job plans.
CREATE TABLE planviz_revisions (
    conversation_id  TEXT    NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    provider_turn_id TEXT    NOT NULL,
    revision         INTEGER NOT NULL,
    plan_json        TEXT    NOT NULL CHECK (json_valid(plan_json)),
    recorded_at      TEXT    NOT NULL,
    PRIMARY KEY (conversation_id, provider_turn_id, revision)
);
CREATE INDEX idx_planviz_revisions_conv_recorded ON planviz_revisions (conversation_id, recorded_at DESC);

CREATE TABLE planviz_crew_revisions (
    crew_job_id  TEXT    NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
    revision     INTEGER NOT NULL,
    plan_json    TEXT    NOT NULL CHECK (json_valid(plan_json)),
    recorded_at  TEXT    NOT NULL,
    PRIMARY KEY (crew_job_id, revision)
);

-- +goose Down
DROP TABLE IF EXISTS planviz_crew_revisions;
DROP INDEX IF EXISTS idx_planviz_revisions_conv_recorded;
DROP TABLE IF EXISTS planviz_revisions;
