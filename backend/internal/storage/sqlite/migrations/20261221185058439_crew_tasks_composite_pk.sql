-- +goose Up
-- +goose StatementBegin
DROP TRIGGER IF EXISTS crew_tasks_cdc_insert;
DROP TRIGGER IF EXISTS crew_tasks_cdc_update;
DROP INDEX IF EXISTS idx_crew_tasks_job_pos;

CREATE TABLE crew_tasks_new (
    id          TEXT      NOT NULL,
    job_id      TEXT      NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
    position    INTEGER   NOT NULL,
    title       TEXT      NOT NULL,
    assignee_id TEXT      NOT NULL DEFAULT '',
    state       TEXT      NOT NULL CHECK (state IN ('pending', 'in_progress', 'done')),
    updated_at  TEXT      NOT NULL,
    PRIMARY KEY (job_id, id)
);

INSERT INTO crew_tasks_new (id, job_id, position, title, assignee_id, state, updated_at)
SELECT id, job_id, position, title, assignee_id, state, updated_at
FROM crew_tasks;

DROP TABLE crew_tasks;
ALTER TABLE crew_tasks_new RENAME TO crew_tasks;
CREATE INDEX idx_crew_tasks_job_pos ON crew_tasks (job_id, position);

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

CREATE TRIGGER crew_tasks_cdc_delete
AFTER DELETE ON crew_tasks
BEGIN
    INSERT INTO change_log (project_id, session_id, event_type, payload, created_at)
    SELECT j.project_id, NULL, 'crew_updated',
        json_object('kind', 'task', 'jobId', OLD.job_id),
        CURRENT_TIMESTAMP
    FROM crew_jobs j
    WHERE j.id = OLD.job_id;
END;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TRIGGER IF EXISTS crew_tasks_cdc_delete;
DROP TRIGGER IF EXISTS crew_tasks_cdc_update;
DROP TRIGGER IF EXISTS crew_tasks_cdc_insert;
DROP INDEX IF EXISTS idx_crew_tasks_job_pos;

CREATE TABLE crew_tasks_old (
    id          TEXT      PRIMARY KEY,
    job_id      TEXT      NOT NULL REFERENCES crew_jobs(id) ON DELETE CASCADE,
    position    INTEGER   NOT NULL,
    title       TEXT      NOT NULL,
    assignee_id TEXT      NOT NULL DEFAULT '',
    state       TEXT      NOT NULL CHECK (state IN ('pending', 'in_progress', 'done')),
    updated_at  TEXT      NOT NULL
);

INSERT OR IGNORE INTO crew_tasks_old (id, job_id, position, title, assignee_id, state, updated_at)
SELECT id, job_id, position, title, assignee_id, state, updated_at
FROM crew_tasks;

DROP TABLE crew_tasks;
ALTER TABLE crew_tasks_old RENAME TO crew_tasks;
CREATE INDEX idx_crew_tasks_job_pos ON crew_tasks (job_id, position);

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
