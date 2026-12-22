-- Fork addition (Plans): SQL queries for planviz_plan_reviews.

-- name: InsertPlanReview :exec
INSERT INTO planviz_plan_reviews (
    id, plan_id, approved_revision, harness, reviewer_session_id,
    status, verdict, summary, notes_json, created_at, started_at, ended_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: UpdatePlanReview :exec
UPDATE planviz_plan_reviews
SET reviewer_session_id = ?, status = ?, verdict = ?, summary = ?, notes_json = ?, started_at = ?, ended_at = ?
WHERE id = ?;

-- name: SetPlanReviewSessionID :exec
UPDATE planviz_plan_reviews
SET reviewer_session_id = ?
WHERE id = ?;

-- name: GetLatestPlanReview :one
SELECT * FROM planviz_plan_reviews
WHERE plan_id = ?
ORDER BY created_at DESC
LIMIT 1;

-- name: ListPlanReviews :many
SELECT * FROM planviz_plan_reviews
WHERE plan_id = ?
ORDER BY created_at DESC;

-- name: GetLatestPlanReviewByReviewerSession :one
SELECT * FROM planviz_plan_reviews
WHERE reviewer_session_id = ?
ORDER BY created_at DESC
LIMIT 1;
