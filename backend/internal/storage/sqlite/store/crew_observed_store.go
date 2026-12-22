// Fork addition (Crew). Stores the model and effort providers report.
package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/gen"
)

// RecordObservedModel replaces the model and effort the provider last reported; empty means it reports none.
func (s *Store) RecordObservedModel(ctx context.Context, conversationID, model, effort string, observedAt time.Time) error {
	q, unlock := s.conversationWriter(ctx)
	defer unlock()
	return q.UpsertConversationObservedModel(ctx, gen.UpsertConversationObservedModelParams{
		ConversationID: conversationID,
		Model:          model,
		Effort:         effort,
		ObservedAt:     formatCrewTime(observedAt),
	})
}

// ConversationObservedModel loads the last provider-reported model/effort for a conversation.
func (s *Store) ConversationObservedModel(ctx context.Context, conversationID string) (*domain.ObservedModelReport, error) {
	row, err := s.qr.GetConversationObservedModel(ctx, conversationID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, errors.Errorf("get observed model for %s: %w", conversationID, err)
	}
	return &domain.ObservedModelReport{
		Model:      row.Model,
		Effort:     row.Effort,
		ObservedAt: parseCrewTime(row.ObservedAt),
	}, nil
}

// ListSessionModelFacts reads the model facts of jobID's seated sessions, or of every job's when empty.
func (s *Store) ListSessionModelFacts(ctx context.Context, projectID domain.ProjectID, jobID string) (map[domain.SessionID]domain.SessionModelFacts, error) {
	rows, err := s.qr.ListProjectSessionModelFacts(ctx, gen.ListProjectSessionModelFactsParams{ProjectID: &projectID, JobID: jobID})
	if err != nil {
		return nil, errors.Errorf("list session model facts for %s: %w", projectID, err)
	}
	out := make(map[domain.SessionID]domain.SessionModelFacts, len(rows))
	for _, row := range rows {
		facts := domain.SessionModelFacts{
			ConfiguredModel:  strings.TrimSpace(row.ConfiguredModel),
			ConfiguredEffort: strings.TrimSpace(row.ConfiguredEffort),
			UsageModel:       strings.TrimSpace(row.UsageModel),
		}
		if raw := strings.TrimSpace(row.ModelRerouteJson); raw != "" {
			var rr domain.ConversationModelReroute
			if json.Unmarshal([]byte(raw), &rr) == nil {
				facts.ModelReroute = &rr
			}
		}
		if row.ObservedAt != "" {
			facts.Observed = &domain.ObservedModelReport{
				Model:      strings.TrimSpace(row.ObservedModel),
				Effort:     strings.TrimSpace(row.ObservedEffort),
				ObservedAt: parseCrewTime(row.ObservedAt),
			}
		}
		out[row.SessionID] = facts
	}
	return out, nil
}
