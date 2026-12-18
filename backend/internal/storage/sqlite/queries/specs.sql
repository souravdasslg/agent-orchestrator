-- Fork addition (Specs): SQL queries for project spec index and monotonic ID tracking.

-- name: DeleteSpecIndexForProject :exec
DELETE FROM spec_index WHERE project_id = ?;

-- name: UpsertSpecIndexRow :exec
INSERT INTO spec_index (
    project_id, feature_id, rel_path, area, slug, title, status,
    owner, part_of, needs_json, replaces_json, requirements_json,
    file_hash, last_commit, last_commit_at, dirty, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(project_id, feature_id) DO UPDATE SET
    rel_path = excluded.rel_path,
    area = excluded.area,
    slug = excluded.slug,
    title = excluded.title,
    status = excluded.status,
    owner = excluded.owner,
    part_of = excluded.part_of,
    needs_json = excluded.needs_json,
    replaces_json = excluded.replaces_json,
    requirements_json = excluded.requirements_json,
    file_hash = excluded.file_hash,
    last_commit = excluded.last_commit,
    last_commit_at = excluded.last_commit_at,
    dirty = excluded.dirty,
    updated_at = excluded.updated_at;

-- name: ListSpecIndex :many
SELECT * FROM spec_index WHERE project_id = ? ORDER BY rel_path ASC;

-- name: GetSpecIndexByFeature :one
SELECT * FROM spec_index WHERE project_id = ? AND feature_id = ? LIMIT 1;

-- name: GetSpecIndexByPath :one
SELECT * FROM spec_index WHERE project_id = ? AND rel_path = ? LIMIT 1;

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
