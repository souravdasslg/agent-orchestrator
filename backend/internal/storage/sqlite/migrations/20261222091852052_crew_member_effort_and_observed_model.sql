-- +goose Up
ALTER TABLE crew_members ADD COLUMN effort TEXT NOT NULL DEFAULT '';

CREATE TABLE conversation_observed_models (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    session_id      TEXT NOT NULL DEFAULT '',
    model           TEXT NOT NULL DEFAULT '',
    effort          TEXT NOT NULL DEFAULT '',
    observed_at     TEXT NOT NULL
);

CREATE INDEX idx_conversation_observed_models_session
    ON conversation_observed_models (session_id)
    WHERE session_id <> '';

-- +goose Down
DROP INDEX IF EXISTS idx_conversation_observed_models_session;
DROP TABLE IF EXISTS conversation_observed_models;
ALTER TABLE crew_members DROP COLUMN effort;
