// Fork addition (Specs): sessions that write a project's specs stay read-only, also after a restart.
package sessionmanager

import (
	"context"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const envSpecWriter = "AO_SPEC_WRITER"

type specRunStore interface {
	WritesSpecs(ctx context.Context, sessionID domain.SessionID) (bool, error)
}

func applySpecWriterEnv(env map[string]string, writer bool) {
	if writer && env != nil {
		env[envSpecWriter] = "1"
	}
}

func (m *Manager) isSpecWriter(ctx context.Context, id domain.SessionID) bool {
	runs, ok := m.store.(specRunStore)
	if !ok {
		return false
	}
	writes, err := runs.WritesSpecs(ctx, id)
	return err == nil && writes
}
