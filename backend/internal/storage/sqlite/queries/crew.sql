-- Fork addition (Crew).

-- name: ListCrewMembers :many
SELECT member_id, role, name, look, description, call_when, access,
       harness, model, effort, imported_from, instructions
FROM crew_members
WHERE project_id = ?
ORDER BY position;

-- name: DeleteCrewMembers :exec
DELETE FROM crew_members WHERE project_id = ?;

-- name: InsertCrewMember :exec
INSERT INTO crew_members (
    project_id, member_id, position, role, name, look, description,
    call_when, access, harness, model, effort, imported_from, instructions
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: UpsertCrewSeat :exec
INSERT INTO crew_seats (session_id, member_id, job_id)
VALUES (?, ?, ?)
ON CONFLICT (session_id) DO UPDATE SET
    member_id = excluded.member_id,
    job_id = COALESCE(excluded.job_id, crew_seats.job_id);

-- name: GetCrewSeat :one
SELECT member_id, job_id FROM crew_seats WHERE session_id = ?;
