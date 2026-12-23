// Fork addition (Specs): connects runs of spec-writing agents to sessions, chats, usage and installed agents.
package daemon

import (
	"context"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	codemapsvc "github.com/aoagents/agent-orchestrator/backend/internal/codemap"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	agentsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/agent"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	sessionsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/session"
	"github.com/aoagents/agent-orchestrator/backend/internal/specrun"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// specWriters is made before the chat service, whose store runs follow, and gets the services it needs in start.
type specWriters struct {
	runs     *specrun.Service
	log      *slog.Logger
	sessions *sessionsvc.Service
	chats    *chatsvc.Service
	agents   *agentsvc.Service
	usage    freshUsageSummary
}

func newSpecWriters(st *store.Store, specSvc *specs.Service, log *slog.Logger) *specWriters {
	r := &specWriters{log: log}
	r.runs = specrun.New(specrun.Options{
		Store: st, Specs: specSvc, Sessions: r, Harness: r.pickHarness, CountFiles: codemapsvc.CountCodeFiles, Log: log,
		Usage: func(ctx context.Context, project domain.ProjectID) ([]domain.CompactSessionUsage, error) {
			return r.usage.ListCompact(ctx, project)
		},
	})
	return r
}

func (r *specWriters) start(ctx context.Context, sessions *sessionsvc.Service, chats *chatsvc.Service, agents *agentsvc.Service, usage freshUsageSummary) {
	r.sessions, r.chats, r.agents, r.usage = sessions, chats, agents, usage
	if err := r.runs.Resume(ctx); err != nil {
		r.log.WarnContext(ctx, "could not pick up every spec run", "error", err)
	}
}

// Start implements specrun.Sessions.
func (r *specWriters) Start(ctx context.Context, in specrun.WriterStart) (domain.SessionID, error) {
	sess, _, _, err := r.sessions.Spawn(ctx, ports.SpawnConfig{
		ProjectID:           in.ProjectID,
		Kind:                domain.KindWorker,
		Harness:             in.Harness,
		RequestedMode:       domain.SessionModeChat,
		Prompt:              in.Prompt,
		DisplayName:         fmt.Sprintf("Writing specs (%s)", in.Name),
		DisplayNameExplicit: true,
		ReadOnly:            true,
		JoinSession:         in.Join,
		SpecRunID:           in.RunID,
		Async:               true,
	})
	return sess.ID, err
}

// Tell implements specrun.Sessions.
func (r *specWriters) Tell(ctx context.Context, id domain.SessionID, text string) error {
	_, err := r.chats.RelaySessionChatTurn(ctx, id, text, "", ports.MessageDeliveryOptions{SenderName: "Specs"})
	return err
}

// Interrupt implements specrun.Sessions.
func (r *specWriters) Interrupt(ctx context.Context, id domain.SessionID) error {
	return r.chats.Interrupt(ctx, id)
}

// End implements specrun.Sessions.
func (r *specWriters) End(ctx context.Context, id domain.SessionID) error {
	_, err := r.sessions.Kill(ctx, id)
	return err
}

// specHarnesses are the agents whose driver can hold a session read-only.
var specHarnesses = []domain.AgentHarness{domain.HarnessClaudeCode, domain.HarnessCodex}

func (r *specWriters) pickHarness(ctx context.Context, project domain.ProjectRecord, wanted domain.AgentHarness) (domain.AgentHarness, error) {
	if wanted != "" && !slices.Contains(specHarnesses, wanted) {
		return "", apierr.Invalid("SPEC_RUN_AGENT_UNSUPPORTED", "Only claude-code and codex can write specs", map[string]any{"harness": string(wanted)})
	}
	candidates := []domain.AgentHarness{wanted}
	if wanted == "" {
		candidates = append([]domain.AgentHarness{project.Config.Worker.Harness}, specHarnesses...)
	}
	readiness, err := r.agents.EnsureReadiness(ctx, []string{string(domain.HarnessClaudeCode), string(domain.HarnessCodex)}, domain.AgentReadinessPurposeDisplay)
	if err != nil {
		return "", err
	}
	for _, h := range candidates {
		for _, a := range readiness.Agents {
			if slices.Contains(specHarnesses, h) && strings.EqualFold(a.ID, string(h)) &&
				a.Installation.State == domain.AgentInstallationInstalled && a.Authentication.State != domain.AgentAuthenticationUnauthorized {
				return h, nil
			}
		}
	}
	return "", apierr.Conflict("SPEC_RUN_NO_AGENT", "Writing specs needs Claude Code or Codex, installed and signed in", nil)
}
