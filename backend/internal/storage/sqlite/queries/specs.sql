-- Fork addition (Specs): SQL queries for monotonic ID tracking.

-- name: GetSpecIDs :one
SELECT * FROM spec_ids WHERE project_id = ? LIMIT 1;

-- name: UpsertSpecIDs :exec
INSERT INTO spec_ids (project_id, highest_feature_num, highest_req_by_feature_json, updated_at)
VALUES (?, ?, ?, ?)
ON CONFLICT(project_id) DO UPDATE SET
    highest_feature_num = CASE
        WHEN excluded.highest_feature_num > spec_ids.highest_feature_num THEN excluded.highest_feature_num
        ELSE spec_ids.highest_feature_num
    END,
    highest_req_by_feature_json = excluded.highest_req_by_feature_json,
    updated_at = excluded.updated_at;
