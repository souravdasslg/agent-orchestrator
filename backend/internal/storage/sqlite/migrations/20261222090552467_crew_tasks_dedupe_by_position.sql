-- +goose Up
-- +goose StatementBegin
-- A plan's tasks carry the time of its plan message, so an untouched task of an older plan is stale. Other tasks at a taken position move to a free one.
CREATE TEMP TABLE _crew_task_dedupe (
    job_id      TEXT    NOT NULL,
    old_id      TEXT    NOT NULL,
    keep_id     TEXT    NOT NULL,
    position    INTEGER NOT NULL,
    state       TEXT    NOT NULL,
    assignee_id TEXT    NOT NULL,
    PRIMARY KEY (job_id, old_id)
);

INSERT INTO _crew_task_dedupe (job_id, old_id, keep_id, position, state, assignee_id)
WITH tagged AS (
    SELECT
        t.rowid AS seq, t.id, t.job_id, t.position, t.title, t.assignee_id,
        CASE t.state WHEN 'done' THEN 2 WHEN 'in_progress' THEN 1 ELSE 0 END AS state_rank,
        COALESCE(json_type(j.plan_steps_json, '$[' || t.position || ']') = 'text'
            AND t.title = json_extract(j.plan_steps_json, '$[' || t.position || ']'), 0) AS in_plan,
        t.state = 'pending'
            AND EXISTS (
                SELECT 1 FROM crew_messages m
                WHERE m.job_id = t.job_id AND m.kind = 'plan' AND m.created_at = t.updated_at)
            AND EXISTS (
                SELECT 1 FROM crew_messages m
                WHERE m.job_id = t.job_id AND m.kind = 'plan' AND m.created_at > t.updated_at) AS stale
    FROM crew_tasks t
    JOIN crew_jobs j ON j.id = t.job_id
),
titled AS (
    SELECT
        tagged.*,
        FIRST_VALUE(assignee_id) OVER (
            PARTITION BY job_id, position, title
            ORDER BY assignee_id <> '' DESC, state_rank DESC, stale, seq DESC
        ) AS best_assignee
    FROM tagged
),
tasks AS (
    SELECT
        job_id, position, title, best_assignee,
        MAX(seq) AS seq,
        MAX(state_rank) AS state_rank,
        ROW_NUMBER() OVER (
            PARTITION BY job_id, position ORDER BY MAX(in_plan) DESC, MAX(seq) DESC
        ) AS place
    FROM titled
    GROUP BY job_id, position, title, best_assignee
    HAVING MIN(stale) = 0
),
kept AS (
    SELECT
        job_id, position, title, place, best_assignee,
        CASE state_rank WHEN 2 THEN 'done' WHEN 1 THEN 'in_progress' ELSE 'pending' END AS state,
        (SELECT id FROM crew_tasks WHERE crew_tasks.rowid = tasks.seq) AS keep_id,
        CASE WHEN place = 1 THEN position ELSE
            (SELECT MAX(m.position) FROM crew_tasks m WHERE m.job_id = tasks.job_id)
            + ROW_NUMBER() OVER (PARTITION BY job_id, place = 1 ORDER BY position, place)
        END AS new_position
    FROM tasks
)
SELECT t.job_id, t.id, COALESCE(k.keep_id, ''), COALESCE(k.new_position, 0), COALESCE(k.state, ''), COALESCE(k.best_assignee, '')
FROM tagged t
LEFT JOIN kept k ON k.job_id = t.job_id AND k.position = t.position
 AND k.place = COALESCE(
    (SELECT own.place FROM kept own
     WHERE own.job_id = t.job_id AND own.position = t.position AND own.title = t.title), 1);

UPDATE crew_tasks
SET position = (SELECT d.position FROM _crew_task_dedupe d WHERE d.job_id = crew_tasks.job_id AND d.old_id = crew_tasks.id),
    state = (SELECT d.state FROM _crew_task_dedupe d WHERE d.job_id = crew_tasks.job_id AND d.old_id = crew_tasks.id),
    assignee_id = (SELECT d.assignee_id FROM _crew_task_dedupe d WHERE d.job_id = crew_tasks.job_id AND d.old_id = crew_tasks.id)
WHERE EXISTS (
    SELECT 1 FROM _crew_task_dedupe d
    WHERE d.job_id = crew_tasks.job_id
      AND d.old_id = crew_tasks.id
      AND d.keep_id = crew_tasks.id
      AND (d.position <> crew_tasks.position OR d.state <> crew_tasks.state OR d.assignee_id <> crew_tasks.assignee_id)
);

UPDATE crew_messages
SET handoff_task_id = (
    SELECT d.keep_id FROM _crew_task_dedupe d
    WHERE d.job_id = crew_messages.job_id AND d.old_id = crew_messages.handoff_task_id
)
WHERE EXISTS (
    SELECT 1 FROM _crew_task_dedupe d
    WHERE d.job_id = crew_messages.job_id
      AND d.old_id = crew_messages.handoff_task_id
      AND d.old_id <> d.keep_id
);

DELETE FROM crew_tasks
WHERE EXISTS (
    SELECT 1 FROM _crew_task_dedupe d
    WHERE d.job_id = crew_tasks.job_id
      AND d.old_id = crew_tasks.id
      AND d.old_id <> d.keep_id
);

DROP TABLE _crew_task_dedupe;
-- +goose StatementEnd

-- +goose Down
-- Data-only deduplication cannot restore deleted duplicate rows.
SELECT 1;
