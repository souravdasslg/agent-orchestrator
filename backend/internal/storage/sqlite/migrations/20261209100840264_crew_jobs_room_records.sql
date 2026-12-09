-- +goose NO TRANSACTION
-- +goose Up
-- +goose StatementBegin
-- Fork addition (Crew): jobs, room messages, shared tasks, job seats, PM
-- records, and the 'crew_updated' CDC event on fork tables only.
--
-- Widen change_log.event_type CHECK in place (anchoring on 'session_created'
-- so upstream's trailing 'bot_deleted' stays intact), matching how
-- 20261130152106684_bots_schema_vocabulary.sql avoids rebuilding change_log.
PRAGMA writable_schema=ON;

UPDATE sqlite_schema
SET sql = replace(
    sql,
    '''session_created'',',
    '''session_created'', ''crew_updated'','
)
WHERE type = 'table' AND name = 'change_log'
  AND instr(sql, '''crew_updated''') = 0;

PRAGMA writable_schema=RESET;

CREATE TEMP TABLE crew_cdc_vocabulary_guard (
    widened INTEGER CHECK (widened = 1)
);
INSERT INTO crew_cdc_vocabulary_guard
SELECT COUNT(*) FROM sqlite_schema
WHERE type = 'table' AND name = 'change_log'
  AND instr(sql, '''crew_updated''') > 0;
DROP TABLE crew_cdc_vocabulary_guard;

CREATE TABLE crew_jobs (
    id                 TEXT      PRIMARY KEY,
    project_id         TEXT      NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title              TEXT      NOT NULL,
    input_text         TEXT      NOT NULL,
    input_links_json   TEXT      NOT NULL DEFAULT '[]' CHECK (json_valid(input_links_json)),
    phase              TEXT      NOT NULL CHECK (phase IN ('planning', 'awaiting_approval', 'running', 'done', 'cancelled')),
    branch             TEXT      NOT NULL,
    plan_summary       TEXT      NOT NULL DEFAULT '',
    plan_steps_json    TEXT      NOT NULL DEFAULT '[]' CHECK (json_valid(plan_steps_json)),
    pm_brief           TEXT      NOT NULL DEFAULT '',
    approved_at        TEXT      NOT NULL DEFAULT '',
    agent_msg_count    INTEGER   NOT NULL DEFAULT 0,
    agent_msg_budget   INTEGER   NOT NULL DEFAULT 120,
    latest_sequence    INTEGER   NOT NULL DEFAULT 0,
    created_at         TEXT      NOT NULL,
    updated_at         TEXT      NOT NULL
);
CREATE INDEX idx_crew_jobs_project_created ON crew_jobs (project_id, created_at DESC);

CREATE TABLE crew_job_seats (
    job_id          TEXT      NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
    member_id       TEXT      NOT NULL,
    position        INTEGER   NOT NULL,
    session_id      TEXT      REFERENCES sessions(id) ON DELETE SET NULL,
    standby         INTEGER   NOT NULL DEFAULT 0 CHECK (standby IN (0, 1)),
    called_reason   TEXT      NOT NULL DEFAULT '',
    done_note       TEXT      NOT NULL DEFAULT '',
    completed_at    TEXT      NOT NULL DEFAULT '',
    created_at      TEXT      NOT NULL,
    PRIMARY KEY (job_id, member_id)
);
CREATE INDEX idx_crew_job_seats_session ON crew_job_seats (session_id) WHERE session_id IS NOT NULL;

CREATE TABLE crew_messages (
    id              TEXT      PRIMARY KEY,
    job_id          TEXT      NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
    sequence        INTEGER   NOT NULL,
    author_kind     TEXT      NOT NULL CHECK (author_kind IN ('member', 'user', 'system')),
    author_id       TEXT      NOT NULL DEFAULT '',
    kind            TEXT      NOT NULL CHECK (kind IN ('post', 'plan', 'handoff', 'task', 'approval')),
    text            TEXT      NOT NULL,
    mentions_json   TEXT      NOT NULL DEFAULT '[]' CHECK (json_valid(mentions_json)),
    handoff_to_id   TEXT      NOT NULL DEFAULT '',
    handoff_task_id TEXT      NOT NULL DEFAULT '',
    created_at      TEXT      NOT NULL,
    UNIQUE (job_id, sequence)
);
CREATE INDEX idx_crew_messages_job_seq ON crew_messages (job_id, sequence);

CREATE TABLE crew_tasks (
    id          TEXT      PRIMARY KEY,
    job_id      TEXT      NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
    position    INTEGER   NOT NULL,
    title       TEXT      NOT NULL,
    assignee_id TEXT      NOT NULL DEFAULT '',
    state       TEXT      NOT NULL CHECK (state IN ('pending', 'in_progress', 'done')),
    updated_at  TEXT      NOT NULL
);
CREATE INDEX idx_crew_tasks_job_pos ON crew_tasks (job_id, position);

CREATE TABLE crew_records (
    id                TEXT      PRIMARY KEY,
    project_id        TEXT      NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind              TEXT      NOT NULL CHECK (kind IN ('decision', 'change', 'feature')),
    number            INTEGER   NOT NULL,
    title             TEXT      NOT NULL,
    status            TEXT      NOT NULL,
    body              TEXT      NOT NULL DEFAULT '',
    rationale         TEXT      NOT NULL DEFAULT '',
    rejected_json     TEXT      NOT NULL DEFAULT '[]' CHECK (json_valid(rejected_json)),
    done_when_json    TEXT      NOT NULL DEFAULT '[]' CHECK (json_valid(done_when_json)),
    decided_by        TEXT      NOT NULL DEFAULT '' CHECK (decided_by IN ('', 'user', 'crew')),
    source_message_id TEXT      REFERENCES crew_messages(id) ON DELETE SET NULL,
    job_id            TEXT      REFERENCES crew_jobs(id) ON DELETE SET NULL,
    pr_url            TEXT      NOT NULL DEFAULT '',
    feature_refs_json TEXT      NOT NULL DEFAULT '[]' CHECK (json_valid(feature_refs_json)),
    superseded_by     TEXT      NOT NULL DEFAULT '',
    created_at        TEXT      NOT NULL,
    updated_at        TEXT      NOT NULL,
    UNIQUE (project_id, kind, number)
);
CREATE INDEX idx_crew_records_project_kind ON crew_records (project_id, kind, number DESC);
-- +goose StatementEnd

ALTER TABLE crew_seats ADD COLUMN job_id TEXT REFERENCES crew_jobs(id) ON DELETE SET NULL;
CREATE INDEX idx_crew_seats_job ON crew_seats (job_id) WHERE job_id IS NOT NULL;

-- CDC triggers on our new crew tables only (zero triggers on upstream tables).
-- +goose StatementBegin
CREATE TRIGGER crew_jobs_cdc_insert
AFTER INSERT ON crew_jobs
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'job', 'jobId', NEW.id, 'phase', NEW.phase),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_jobs_cdc_update
AFTER UPDATE ON crew_jobs
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'job', 'jobId', NEW.id, 'phase', NEW.phase),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_messages_cdc_insert
AFTER INSERT ON crew_messages
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT j.project_id, NULL, 'crew_updated',
        json_object('kind', 'message', 'jobId', NEW.job_id, 'sequence', NEW.sequence),
        NEW.created_at
    FROM crew_jobs j
    WHERE j.id = NEW.job_id;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_tasks_cdc_insert
AFTER INSERT ON crew_tasks
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT j.project_id, NULL, 'crew_updated',
        json_object('kind', 'task', 'jobId', NEW.job_id),
        NEW.updated_at
    FROM crew_jobs j
    WHERE j.id = NEW.job_id;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_tasks_cdc_update
AFTER UPDATE ON crew_tasks
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT j.project_id, NULL, 'crew_updated',
        json_object('kind', 'task', 'jobId', NEW.job_id),
        NEW.updated_at
    FROM crew_jobs j
    WHERE j.id = NEW.job_id;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_job_seats_cdc_insert
AFTER INSERT ON crew_job_seats
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT j.project_id, NULL, 'crew_updated',
        json_object('kind', 'seat', 'jobId', NEW.job_id),
        NEW.created_at
    FROM crew_jobs j
    WHERE j.id = NEW.job_id;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_job_seats_cdc_update
AFTER UPDATE ON crew_job_seats
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT j.project_id, NULL, 'crew_updated',
        json_object('kind', 'seat', 'jobId', NEW.job_id),
        CURRENT_TIMESTAMP
    FROM crew_jobs j
    WHERE j.id = NEW.job_id;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_records_cdc_insert
AFTER INSERT ON crew_records
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'record', 'recordKind', NEW.kind, 'recordId', NEW.id),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_records_cdc_update
AFTER UPDATE ON crew_records
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'record', 'recordKind', NEW.kind, 'recordId', NEW.id),
        NEW.updated_at);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_members_cdc_insert
AFTER INSERT ON crew_members
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    VALUES (NEW.project_id, NULL, 'crew_updated',
        json_object('kind', 'members'),
        CURRENT_TIMESTAMP);
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER crew_members_cdc_delete
AFTER DELETE ON crew_members
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT OLD.project_id, NULL, 'crew_updated',
        json_object('kind', 'members'),
        CURRENT_TIMESTAMP
    WHERE EXISTS (SELECT 1 FROM projects WHERE id = OLD.project_id);
END;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS crew_members_cdc_delete;
DROP TRIGGER IF EXISTS crew_members_cdc_insert;
DROP TRIGGER IF EXISTS crew_records_cdc_update;
DROP TRIGGER IF EXISTS crew_records_cdc_insert;
DROP TRIGGER IF EXISTS crew_job_seats_cdc_update;
DROP TRIGGER IF EXISTS crew_job_seats_cdc_insert;
DROP TRIGGER IF EXISTS crew_tasks_cdc_update;
DROP TRIGGER IF EXISTS crew_tasks_cdc_insert;
DROP TRIGGER IF EXISTS crew_messages_cdc_insert;
DROP TRIGGER IF EXISTS crew_jobs_cdc_update;
DROP TRIGGER IF EXISTS crew_jobs_cdc_insert;
DROP INDEX IF EXISTS idx_crew_seats_job;
-- +goose StatementEnd
ALTER TABLE crew_seats DROP COLUMN job_id;
-- +goose StatementBegin
DROP TABLE IF EXISTS crew_records;
DROP TABLE IF EXISTS crew_tasks;
DROP TABLE IF EXISTS crew_messages;
DROP TABLE IF EXISTS crew_job_seats;
DROP TABLE IF EXISTS crew_jobs;

DELETE FROM change_log WHERE event_type = 'crew_updated';

PRAGMA writable_schema=ON;
UPDATE sqlite_schema
SET sql = replace(
    sql,
    '''session_created'', ''crew_updated'',',
    '''session_created'','
)
WHERE type = 'table' AND name = 'change_log';
PRAGMA writable_schema=RESET;
-- +goose StatementEnd
