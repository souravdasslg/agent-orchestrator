-- +goose Up
-- +goose StatementBegin
CREATE TEMP TABLE _crew_task_dedupe (
    job_id          TEXT    NOT NULL,
    position        INTEGER NOT NULL,
    old_id          TEXT    NOT NULL,
    keep_id         TEXT    NOT NULL,
    best_state_rank INTEGER NOT NULL
);

INSERT INTO _crew_task_dedupe (job_id, position, old_id, keep_id, best_state_rank)
WITH ranked AS (
    SELECT
        t.job_id,
        t.position,
        t.id,
        ROW_NUMBER() OVER (
            PARTITION BY t.job_id, t.position
            ORDER BY
                CASE
                    WHEN json_type(j.plan_steps_json, '$[' || t.position || ']') = 'text'
                     AND t.title = json_extract(j.plan_steps_json, '$[' || t.position || ']')
                    THEN 1 ELSE 0
                END DESC,
                t.rowid DESC
        ) AS rn,
        MAX(CASE t.state WHEN 'done' THEN 2 WHEN 'in_progress' THEN 1 ELSE 0 END)
            OVER (PARTITION BY t.job_id, t.position) AS best_state_rank
    FROM crew_tasks t
    JOIN crew_jobs j ON j.id = t.job_id
),
survivors AS (
    SELECT job_id, position, id AS keep_id, best_state_rank
    FROM ranked
    WHERE rn = 1
)
SELECT r.job_id, r.position, r.id, s.keep_id, s.best_state_rank
FROM ranked r
JOIN survivors s ON s.job_id = r.job_id AND s.position = r.position;

UPDATE crew_tasks
SET state = CASE (
        SELECT d.best_state_rank FROM _crew_task_dedupe d
        WHERE d.job_id = crew_tasks.job_id AND d.keep_id = crew_tasks.id
        LIMIT 1
    )
    WHEN 2 THEN 'done'
    WHEN 1 THEN 'in_progress'
    ELSE 'pending'
END
WHERE EXISTS (
    SELECT 1 FROM _crew_task_dedupe d
    WHERE d.job_id = crew_tasks.job_id
      AND d.keep_id = crew_tasks.id
      AND d.old_id <> d.keep_id
);

UPDATE crew_messages
SET handoff_task_id = (
    SELECT d.keep_id FROM _crew_task_dedupe d
    WHERE d.job_id = crew_messages.job_id
      AND d.old_id = crew_messages.handoff_task_id
      AND d.old_id <> d.keep_id
    LIMIT 1
)
WHERE handoff_task_id <> ''
  AND EXISTS (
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
