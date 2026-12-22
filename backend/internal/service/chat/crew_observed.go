// Fork addition (Crew). Captures provider-reported model and effort from live
// ConfigOptions and ModelRerouted events without mutating user settings.
package chat

import (
	"context"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

type observedModelStore interface {
	RecordObservedModel(ctx context.Context, conversationID string, sessionID domain.SessionID, model, effort string, observedAt time.Time) error
	ConversationObservedModel(ctx context.Context, conversationID string) (*domain.ObservedModelReport, error)
}

func isPlaceholderModelValue(v string) bool {
	s := strings.TrimSpace(strings.ToLower(v))
	return s == "" || s == "default" || s == "auto"
}

// extractObservedFromConfigOptions reads the provider's live reported model and
// effort values from its ConfigOptions catalog.
func extractObservedFromConfigOptions(options []ports.ChatConfigOption) (model, effort string) {
	for _, opt := range options {
		val := strings.TrimSpace(opt.Current.Select)
		cat := strings.ToLower(strings.TrimSpace(opt.Category))
		id := strings.ToLower(strings.TrimSpace(opt.ID))
		switch {
		case cat == "model" || id == "model":
			if !isPlaceholderModelValue(val) {
				model = val
			} else {
				for _, ch := range opt.Choices {
					if ch.Value == val && !isPlaceholderModelValue(ch.Name) {
						model = strings.TrimSpace(ch.Name)
						break
					}
				}
			}
		case cat == "thought_level" || id == "thought_level" || id == "effort" || id == "reasoning_effort":
			if val != "" && !strings.EqualFold(val, "default") {
				effort = val
			}
		}
	}
	return model, effort
}

func (s *Service) recordObservedModel(ctx context.Context, conversationID string, sessionID domain.SessionID, model, effort string, at time.Time) {
	store, ok := s.store.(observedModelStore)
	if !ok || conversationID == "" || (strings.TrimSpace(model) == "" && strings.TrimSpace(effort) == "") {
		return
	}
	_ = store.RecordObservedModel(ctx, conversationID, sessionID, model, effort, at)
}

func (s *Service) recordObservedFromOptions(ctx context.Context, conversationID string, sessionID domain.SessionID, options []ports.ChatConfigOption) {
	model, effort := extractObservedFromConfigOptions(options)
	if model == "" && effort == "" {
		return
	}
	s.recordObservedModel(ctx, conversationID, sessionID, model, effort, s.now())
}

func (s *Service) observeControllerConfigOptions(ctx context.Context, controller *Controller) {
	if controller == nil || controller.reviewID != "" {
		return
	}
	configurer, ok := controller.conv.(ports.ChatConfigOptionController)
	if !ok {
		return
	}
	readCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	options, err := configurer.ListConfigOptions(readCtx)
	if err != nil || len(options) == 0 {
		return
	}
	s.recordObservedFromOptions(readCtx, controller.conversation.ID, controller.sessionID, options)
}

func (s *Service) hydrateObservedModel(ctx context.Context, conv *domain.ConversationRecord) {
	if conv == nil || conv.ID == "" {
		return
	}
	store, ok := s.store.(observedModelStore)
	if !ok {
		return
	}
	obs, err := store.ConversationObservedModel(ctx, conv.ID)
	if err == nil && obs != nil {
		conv.ObservedModel = obs
	}
}

func (c *Controller) recordObservedModel(ctx context.Context, model, effort string, at time.Time) {
	store, ok := c.store.(observedModelStore)
	if !ok || c.conversation.ID == "" || (strings.TrimSpace(model) == "" && strings.TrimSpace(effort) == "") {
		return
	}
	_ = store.RecordObservedModel(ctx, c.conversation.ID, c.sessionID, model, effort, at)
}
