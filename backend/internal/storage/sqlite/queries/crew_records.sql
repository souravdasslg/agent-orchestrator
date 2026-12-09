-- Fork addition (Crew). Queries for PM records: decisions (D-n), changes (C-n), features (F-n).

-- name: NextCrewRecordNumber :one
SELECT CAST(COALESCE(MAX(number), 0) + 1 AS INTEGER) AS next_num
FROM crew_records
WHERE project_id = ? AND kind = ?;

-- name: InsertCrewRecord :exec
INSERT INTO crew_records (
    id, project_id, kind, number, title, status, body, rationale,
    rejected_json, done_when_json, decided_by, source_message_id,
    job_id, pr_url, feature_refs_json, superseded_by, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: GetCrewRecord :one
SELECT id, project_id, kind, number, title, status, body, rationale,
       rejected_json, done_when_json, decided_by, source_message_id,
       job_id, pr_url, feature_refs_json, superseded_by, created_at, updated_at
FROM crew_records
WHERE id = ?;

-- name: ListCrewRecords :many
SELECT id, project_id, kind, number, title, status, body, rationale,
       rejected_json, done_when_json, decided_by, source_message_id,
       job_id, pr_url, feature_refs_json, superseded_by, created_at, updated_at
FROM crew_records
WHERE project_id = ?
  AND (? = '' OR kind = ?)
  AND (? = '' OR status = ?)
ORDER BY kind ASC, number DESC;

-- name: UpdateCrewRecord :exec
UPDATE crew_records
SET title = ?,
    status = ?,
    body = ?,
    rationale = ?,
    rejected_json = ?,
    done_when_json = ?,
    decided_by = ?,
    source_message_id = ?,
    job_id = ?,
    pr_url = ?,
    feature_refs_json = ?,
    superseded_by = ?,
    updated_at = ?
WHERE id = ?;
