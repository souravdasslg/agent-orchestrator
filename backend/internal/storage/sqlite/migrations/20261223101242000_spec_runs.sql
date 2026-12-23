-- +goose Up
-- Fork addition (Specs): agents writing a project's specs from its code. The event log is what the app replays.
CREATE TABLE spec_runs (
    id               TEXT    PRIMARY KEY,
    project_id       TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind             TEXT    NOT NULL CHECK (kind IN ('write', 'readable')),
    state            TEXT    NOT NULL CHECK (state IN ('running', 'finished', 'stopped', 'failed', 'kept', 'discarded')),
    harness          TEXT    NOT NULL,
    max_agents       INTEGER NOT NULL CHECK (max_agents > 0),
    files_found      INTEGER NOT NULL DEFAULT 0,
    base_feature_num INTEGER NOT NULL DEFAULT 0,
    error            TEXT    NOT NULL DEFAULT '',
    created_at       TEXT    NOT NULL,
    updated_at       TEXT    NOT NULL
);
CREATE UNIQUE INDEX idx_spec_runs_open ON spec_runs (project_id) WHERE state NOT IN ('kept', 'discarded');

CREATE TABLE spec_run_agents (
    session_id TEXT    PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    run_id     TEXT    NOT NULL REFERENCES spec_runs(id) ON DELETE CASCADE,
    name       TEXT    NOT NULL,
    position   INTEGER NOT NULL,
    state      TEXT    NOT NULL CHECK (state IN ('working', 'done', 'lost'))
);
CREATE INDEX idx_spec_run_agents_run ON spec_run_agents (run_id, position);

CREATE TABLE spec_run_features (
    run_id     TEXT    NOT NULL REFERENCES spec_runs(id) ON DELETE CASCADE,
    feature_id TEXT    NOT NULL,
    position   INTEGER NOT NULL,
    title      TEXT    NOT NULL,
    area       TEXT    NOT NULL,
    rel_path   TEXT    NOT NULL,
    hints_json TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(hints_json)),
    state      TEXT    NOT NULL CHECK (state IN ('found', 'taken', 'written', 'failed')),
    session_id TEXT    NOT NULL DEFAULT '',
    losses     INTEGER NOT NULL DEFAULT 0,
    rules      INTEGER NOT NULL DEFAULT 0,
    content    TEXT    NOT NULL DEFAULT '',
    base_hash  TEXT    NOT NULL DEFAULT '',
    PRIMARY KEY (run_id, feature_id)
);

CREATE TABLE spec_run_events (
    run_id     TEXT    NOT NULL REFERENCES spec_runs(id) ON DELETE CASCADE,
    seq        INTEGER NOT NULL,
    event_json TEXT    NOT NULL CHECK (json_valid(event_json)),
    PRIMARY KEY (run_id, seq)
) WITHOUT ROWID;

-- +goose Down
DROP TABLE IF EXISTS spec_run_events;
DROP TABLE IF EXISTS spec_run_features;
DROP TABLE IF EXISTS spec_run_agents;
DROP TABLE IF EXISTS spec_runs;
