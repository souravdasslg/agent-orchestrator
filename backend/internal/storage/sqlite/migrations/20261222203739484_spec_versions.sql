-- +goose Up
-- Fork addition (Specs): every saved version of each feature spec. The highest version is the current text.
CREATE TABLE spec_versions (
    project_id TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    feature_id TEXT    NOT NULL,
    version    INTEGER NOT NULL CHECK (version > 0),
    rel_path   TEXT    NOT NULL,
    content    TEXT    NOT NULL,
    hash       TEXT    NOT NULL,
    summary    TEXT    NOT NULL DEFAULT '',
    author     TEXT    NOT NULL DEFAULT '',
    created_at TEXT    NOT NULL,
    PRIMARY KEY (project_id, feature_id, version)
);
CREATE UNIQUE INDEX idx_spec_versions_path ON spec_versions (project_id, rel_path, version);

-- +goose Down
DROP TABLE IF EXISTS spec_versions;
