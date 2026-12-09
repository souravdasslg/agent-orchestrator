-- +goose Up
-- +goose StatementBegin
-- Fork addition (Crew): per-project crew rules, pinned context items, and crew
-- memory notes, joining the existing 'crew_updated' CDC stream.

CREATE TABLE crew_profiles (
    project_id   TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    instructions TEXT NOT NULL DEFAULT '',
    updated_at   TEXT NOT NULL
);

CREATE TABLE crew_context (
    project_id TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    item_id    TEXT    NOT NULL,
    position   INTEGER NOT NULL,
    kind       TEXT    NOT NULL CHECK (kind IN ('file', 'link')),
    title      TEXT    NOT NULL,
    target     TEXT    NOT NULL,
    note       TEXT    NOT NULL DEFAULT '',
    link_kind  TEXT    NOT NULL DEFAULT '' CHECK (link_kind IN ('', 'figma', 'github', 'other')),
    PRIMARY KEY (project_id, item_id)
);
CREATE INDEX idx_crew_context_project_pos ON crew_context (project_id, position);

CREATE TABLE crew_memory (
    project_id       TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    note_id          TEXT    NOT NULL,
    number           INTEGER NOT NULL,
    text             TEXT    NOT NULL,
    source           TEXT    NOT NULL CHECK (source IN ('user', 'pm')),
    source_record_id TEXT    REFERENCES crew_records(id) ON DELETE SET NULL,
    job_id           TEXT    REFERENCES crew_jobs(id) ON DELETE SET NULL,
    pinned           INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
    archived         INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at       TEXT    NOT NULL,
    updated_at       TEXT    NOT NULL,
    PRIMARY KEY (project_id, note_id),
    UNIQUE (project_id, number)
);
CREATE INDEX idx_crew_memory_project_num ON crew_memory (project_id, number DESC);
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_profiles_cdc_insert
AFTER INSERT ON crew_profiles
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'profile'),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_profiles_cdc_update
AFTER UPDATE ON crew_profiles
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'profile'),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_context_cdc_insert
AFTER INSERT ON crew_context
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'context'),
        CURRENT_TIMESTAMP);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_context_cdc_delete
AFTER DELETE ON crew_context
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT OLD.project_id, NULL, 'crew_updated',
        json_object('kind', 'context'),
        CURRENT_TIMESTAMP
    WHERE EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_memory_cdc_insert
AFTER INSERT ON crew_memory
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'memory', 'noteId', NEW.note_id),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_memory_cdc_update
AFTER UPDATE ON crew_memory
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'memory', 'noteId', NEW.note_id),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_memory_cdc_delete
AFTER DELETE ON crew_memory
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT OLD.project_id, NULL, 'crew_updated',
        json_object('kind', 'memory', 'noteId', OLD.note_id),
        CURRENT_TIMESTAMP
    WHERE EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id);
END;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS crew_memory_cdc_delete;
DROP TRIGGER IF EXISTS crew_memory_cdc_update;
DROP TRIGGER IF EXISTS crew_memory_cdc_insert;
DROP TRIGGER IF EXISTS crew_context_cdc_delete;
DROP TRIGGER IF EXISTS crew_context_cdc_insert;
DROP TRIGGER IF EXISTS crew_profiles_cdc_update;
DROP TRIGGER IF EXISTS crew_profiles_cdc_insert;
DROP TABLE IF EXISTS crew_memory;
DROP TABLE IF EXISTS crew_context;
DROP TABLE IF EXISTS crew_profiles;
-- +goose StatementEnd
