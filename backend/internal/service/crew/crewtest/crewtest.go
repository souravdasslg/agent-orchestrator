// Package crewtest is a fork addition (Crew): what the crew's service, API and
// CLI tests share. A fresh database with one project, and a recorder for the
// spawns a crew start asks for.
package crewtest

import (
	"context"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/sqlitetest"
)

// Project is the one project NewStore registers.
const Project domain.ProjectID = "mer"

// SessionID is the session every recorded spawn returns.
const SessionID domain.SessionID = "mer-1"

// NewStore opens a fresh database holding Project, whose folder is dir.
func NewStore(t testing.TB) (store *sqlite.Store, dir string) {
	t.Helper()
	store = sqlitetest.MustOpen(t)
	dir = t.TempDir()
	if err := store.UpsertProject(context.Background(), domain.ProjectRecord{ID: string(Project), Path: dir, RegisteredAt: time.Now().UTC().Truncate(time.Second)}); err != nil {
		t.Fatal(err)
	}
	return store, dir
}

// Spawns records the last spawn it was asked for and answers with SessionID.
type Spawns struct {
	Config ports.SpawnConfig
}

// Spawn records cfg.
func (s *Spawns) Spawn(_ context.Context, cfg ports.SpawnConfig) (domain.Session, int, int, error) {
	s.Config = cfg
	return domain.Session{SessionRecord: domain.SessionRecord{ID: SessionID}}, 0, 0, nil
}
