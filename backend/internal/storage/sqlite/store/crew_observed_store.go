// Fork addition (Crew). Persistence and batch reads for provider-observed
// conversation model and effort facts.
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

// RecordObservedModel persists a provider-reported model and/or effort for a
// conversation without touching user-configured conversation settings.
func (s *Store) RecordObservedModel(
	ctx context.Context,
	conversationID string,
	sessionID domain.SessionID,
	model, effort string,
	observedAt time.Time,
) error {
	model = strings.TrimSpace(model)
	effort = strings.TrimSpace(effort)
	if conversationID == "" || (model == "" && effort == "") {
		return nil
	}
	if observedAt.IsZero() {
		observedAt = time.Now().UTC()
	}
	q, unlock := s.conversationWriter(ctx)
	defer unlock()
	return q.UpsertConversationObservedModel(ctx, gen.UpsertConversationObservedModelParams{
		ConversationID: conversationID,
		SessionID:      string(sessionID),
		Model:          model,
		Effort:         effort,
		ObservedAt:     formatCrewTime(observedAt),
	})
}

// ConversationObservedModel loads the last provider-reported model/effort for a conversation.
func (s *Store) ConversationObservedModel(ctx context.Context, conversationID string) (*domain.ObservedModelReport, error) {
	if conversationID == "" {
		return nil, nil
	}
	row, err := s.qr.GetConversationObservedModel(ctx, conversationID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, errors.Errorf("get observed model for %s: %w", conversationID, err)
	}
	if row.Model == "" && row.Effort == "" {
		return nil, nil
	}
	return &domain.ObservedModelReport{
		Model:      row.Model,
		Effort:     row.Effort,
		ObservedAt: parseCrewTime(row.ObservedAt),
	}, nil
}

// ListSessionModelFacts batch-loads configured settings, reroutes, observed
// provider reports, and latest native usage models for every session in projectID.
func (s *Store) ListSessionModelFacts(ctx context.Context, projectID domain.ProjectID) (map[domain.SessionID]domain.SessionModelFacts, error) {
	rows, err := s.qr.ListProjectSessionModelFacts(ctx, &projectID)
	if err != nil {
		return nil, errors.Errorf("list session model facts for %s: %w", projectID, err)
	}
	out := make(map[domain.SessionID]domain.SessionModelFacts, len(rows))
	for _, row := range rows {
		id := row.SessionID
		facts := domain.SessionModelFacts{
			SessionID:        id,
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
		if row.ObservedModel != "" || row.ObservedEffort != "" {
			facts.Observed = &domain.ObservedModelReport{
				Model:      strings.TrimSpace(row.ObservedModel),
				Effort:     strings.TrimSpace(row.ObservedEffort),
				ObservedAt: parseCrewTime(row.ObservedAt),
			}
		}
		out[id] = facts
	}
	return out, nil
}
