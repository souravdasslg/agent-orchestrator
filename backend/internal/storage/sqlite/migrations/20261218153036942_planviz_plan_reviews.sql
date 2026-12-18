-- +goose Up
-- Fork addition (Plans): reviewer pass records comparing implementation against the approved plan.
CREATE TABLE planviz_plan_reviews (
    id                  TEXT    PRIMARY KEY,
    plan_id             TEXT    NOT NULL REFERENCES planviz_plans(id) ON DELETE CASCADE,
    approved_revision   INTEGER NOT NULL,
    harness             TEXT    NOT NULL DEFAULT '',
    reviewer_session_id TEXT    NOT NULL DEFAULT '',
    status              TEXT    NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    verdict             TEXT    NOT NULL DEFAULT '' CHECK (verdict IN ('', 'matches', 'differs')),
    summary             TEXT    NOT NULL DEFAULT '',
    notes_json          TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(notes_json)),
    created_at          TEXT    NOT NULL,
    started_at          TEXT    NOT NULL DEFAULT '',
    ended_at            TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX idx_planviz_plan_reviews_plan ON planviz_plan_reviews (plan_id, created_at DESC);

-- +goose Down
DROP TABLE IF EXISTS planviz_plan_reviews;
