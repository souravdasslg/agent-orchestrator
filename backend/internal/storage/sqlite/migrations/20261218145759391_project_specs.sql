-- +goose Up
-- Fork addition (Specs): project spec index and monotonic F-n / R-n high-water marks.
CREATE TABLE spec_index (
    project_id        TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    feature_id        TEXT    NOT NULL,
    rel_path          TEXT    NOT NULL,
    area              TEXT    NOT NULL,
    slug              TEXT    NOT NULL,
    title             TEXT    NOT NULL,
    status            TEXT    NOT NULL,
    owner             TEXT    NOT NULL DEFAULT '',
    part_of           TEXT    NOT NULL DEFAULT '',
    needs_json        TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(needs_json)),
    replaces_json     TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(replaces_json)),
    requirements_json TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(requirements_json)),
    file_hash         TEXT    NOT NULL,
    last_commit       TEXT    NOT NULL DEFAULT '',
    last_commit_at    TEXT    NOT NULL DEFAULT '',
    dirty             INTEGER NOT NULL DEFAULT 0 CHECK (dirty IN (0, 1)),
    updated_at        TEXT    NOT NULL,
    PRIMARY KEY (project_id, feature_id)
);
CREATE INDEX idx_spec_index_project_path ON spec_index (project_id, rel_path);

CREATE TABLE spec_ids (
    project_id                  TEXT    PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    highest_feature_num         INTEGER NOT NULL DEFAULT 0,
    highest_req_by_feature_json TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(highest_req_by_feature_json)),
    updated_at                  TEXT    NOT NULL
);

-- +goose Down
DROP TABLE IF EXISTS spec_ids;
DROP TABLE IF EXISTS spec_index;
