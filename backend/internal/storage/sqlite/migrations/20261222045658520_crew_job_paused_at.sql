-- +goose Up
-- +goose StatementBegin
ALTER TABLE crew_jobs ADD COLUMN paused_at TEXT;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE crew_jobs DROP COLUMN paused_at;
-- +goose StatementEnd
