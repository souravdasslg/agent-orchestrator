-- Fork addition (Specs): SQL queries for spec_versions, where the highest version of a feature is its current text.

-- name: InsertSpecVersion :exec
INSERT INTO spec_versions (project_id, feature_id, version, rel_path, content, hash, summary, author, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: ListCurrentSpecs :many
SELECT v.* FROM spec_versions v
WHERE v.project_id = ?
  AND v.version = (
      SELECT MAX(latest.version) FROM spec_versions latest
      WHERE latest.project_id = v.project_id AND latest.feature_id = v.feature_id
  )
ORDER BY v.rel_path;

-- name: GetCurrentSpec :one
SELECT * FROM spec_versions
WHERE project_id = ? AND feature_id = ?
ORDER BY version DESC
LIMIT 1;

-- name: ListSpecVersionsByPath :many
SELECT version, summary, author, created_at FROM spec_versions
WHERE project_id = ? AND rel_path = ?
ORDER BY version DESC;

-- name: GetSpecVersionByPath :one
SELECT * FROM spec_versions
WHERE project_id = sqlc.arg(project_id) AND rel_path = sqlc.arg(rel_path)
  AND (CAST(sqlc.arg(version) AS INTEGER) = 0 OR version = CAST(sqlc.arg(version) AS INTEGER))
ORDER BY version DESC
LIMIT 1;

