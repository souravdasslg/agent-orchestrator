-- +goose Up
-- Fork addition (Crew). A project's crew: named agents with their own
-- instructions, who know each other. A project with no rows has never saved
-- its crew and uses the built-in defaults; the Captain is always kept, so a
-- saved crew always has at least one row.
CREATE TABLE crew_members (
    project_id    TEXT    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    member_id     TEXT    NOT NULL,
    position      INTEGER NOT NULL,
    role          TEXT    NOT NULL CHECK (role IN ('captain', 'member')),
    name          TEXT    NOT NULL,
    look          TEXT    NOT NULL,
    description   TEXT    NOT NULL,
    -- JSON array of "call me when" hints, such as "figma.com".
    call_when     TEXT    NOT NULL,
    access        TEXT    NOT NULL CHECK (access IN ('writes', 'reads')),
    -- Empty harness or model: the project's own worker agent.
    harness       TEXT    NOT NULL,
    model         TEXT    NOT NULL,
    -- Where an imported member came from, such as ".claude/agents/qa.md".
    imported_from TEXT    NOT NULL,
    -- Last: a long text spills into overflow pages, which the columns before
    -- it never have to walk.
    instructions  TEXT    NOT NULL,
    PRIMARY KEY (project_id, member_id)
);

-- The crew's own check (domain.ValidateCrew) compares names in any case; this
-- index only backs it up, for ASCII names.
CREATE UNIQUE INDEX crew_members_name ON crew_members (project_id, name COLLATE NOCASE);

-- Which member of its project's crew a session is. Written at spawn and read
-- whenever the session's prompt is rebuilt, so a restored member still knows
-- its crew. No link to crew_members: a member removed from the crew keeps its
-- seat and simply drops out of the roster. Kept apart from sessions, whose
-- every update bumps the revision that fences observer writes.
CREATE TABLE crew_seats (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    member_id  TEXT NOT NULL
);

-- +goose Down
DROP TABLE crew_seats;
DROP TABLE crew_members;
