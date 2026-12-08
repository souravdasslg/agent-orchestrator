-- Fork addition (Crew).

-- name: ListCrewMembers :many
SELECT member_id, role, name, look, description, instructions,
       call_when, access, harness, model, imported_from
FROM crew_members
WHERE project_id = ?
ORDER BY position, member_id;

-- name: ListCrewRoster :many
-- A crew as one member's prompt reads it: every member, with only that
-- member's own instructions.
SELECT member_id, role, name, look, description,
       CAST(CASE WHEN member_id = sqlc.arg(member_id) THEN instructions ELSE '' END AS TEXT) AS instructions,
       call_when, access, harness, model, imported_from
FROM crew_members
WHERE project_id = sqlc.arg(project_id)
ORDER BY position, member_id;

-- name: DeleteCrewMembers :exec
DELETE FROM crew_members WHERE project_id = ?;

-- name: InsertCrewMember :exec
INSERT INTO crew_members (
    project_id, member_id, position, role, name, look, description,
    instructions, call_when, access, harness, model, imported_from
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: UpsertCrewSeat :exec
INSERT INTO crew_seats (session_id, member_id)
VALUES (?, ?)
ON CONFLICT (session_id) DO UPDATE SET member_id = excluded.member_id;

-- name: GetCrewSeat :one
SELECT member_id FROM crew_seats WHERE session_id = ?;
