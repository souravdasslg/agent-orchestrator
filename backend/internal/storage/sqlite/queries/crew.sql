-- Fork addition (Crew).

-- name: ListCrewMembers :many
SELECT member_id, position, role, name, look, description, instructions,
       call_when, access, harness, model, built_in, imported_from
FROM crew_members
WHERE project_id = ?
ORDER BY position, member_id;

-- name: DeleteCrewMembers :exec
DELETE FROM crew_members WHERE project_id = ?;

-- name: InsertCrewMember :exec
INSERT INTO crew_members (
    project_id, member_id, position, role, name, look, description,
    instructions, call_when, access, harness, model, built_in, imported_from
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: UpsertCrewSeat :exec
INSERT INTO crew_seats (session_id, project_id, member_id)
VALUES (?, ?, ?)
ON CONFLICT (session_id) DO UPDATE SET
    project_id = excluded.project_id,
    member_id = excluded.member_id;

-- name: GetCrewSeat :one
SELECT project_id, member_id FROM crew_seats WHERE session_id = ?;
