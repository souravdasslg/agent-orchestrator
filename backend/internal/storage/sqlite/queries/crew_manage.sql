-- Fork addition (Crew). Queries for crew rules (profile), pinned context, and memory notes.

-- name: GetCrewProfile :one
SELECT project_id, instructions, updated_at
FROM crew_profiles
WHERE project_id = ?;

-- name: UpsertCrewProfile :exec
INSERT INTO crew_profiles (project_id, instructions, updated_at)
VALUES (?, ?, ?)
ON CONFLICT (project_id) DO UPDATE SET
    instructions = excluded.instructions,
    updated_at   = excluded.updated_at;

-- name: ListCrewContext :many
SELECT project_id, item_id, position, kind, title, target, note, link_kind
FROM crew_context
WHERE project_id = ?
ORDER BY position ASC;

-- name: DeleteCrewContextForProject :exec
DELETE FROM crew_context
WHERE project_id = ?;

-- name: InsertCrewContext :exec
INSERT INTO crew_context (project_id, item_id, position, kind, title, target, note, link_kind)
VALUES (?, ?, ?, ?, ?, ?, ?, ?);

-- name: NextCrewMemoryNumber :one
SELECT CAST(COALESCE(MAX(number), 0) + 1 AS INTEGER) AS next_num
FROM crew_memory
WHERE project_id = ?;

-- name: CountCrewMemoryForProject :one
SELECT COUNT(*)
FROM crew_memory
WHERE project_id = ?;

-- name: InsertCrewMemory :exec
INSERT INTO crew_memory (
    project_id, note_id, number, text, source, source_record_id, job_id,
    pinned, archived, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: GetCrewMemory :one
SELECT project_id, note_id, number, text, source, source_record_id, job_id,
       pinned, archived, created_at, updated_at
FROM crew_memory
WHERE project_id = ? AND note_id = ?;

-- name: ListCrewMemory :many
SELECT project_id, note_id, number, text, source, source_record_id, job_id,
       pinned, archived, created_at, updated_at
FROM crew_memory
WHERE project_id = ?
  AND (? = 1 OR archived = 0)
ORDER BY pinned DESC, number DESC;

-- name: UpdateCrewMemory :execrows
UPDATE crew_memory
SET text       = ?,
    pinned     = ?,
    archived   = ?,
    updated_at = ?
WHERE project_id = ? AND note_id = ?;

-- name: DeleteCrewMemory :execrows
DELETE FROM crew_memory
WHERE project_id = ? AND note_id = ?;
