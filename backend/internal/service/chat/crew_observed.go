// Fork addition (Crew). Records the model and effort a provider reports, apart from the user's own settings.
package chat

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
)

type observedModel struct {
	mu                       sync.Mutex
	loaded                   bool
	last                     *domain.ObservedModelReport
	reroutedFrom, reroutedTo string
	reroutedAt               time.Time
}

// extractObservedFromConfigOptions reads the current model and effort; one the provider does not advertise is nil.
func extractObservedFromConfigOptions(options []ports.ChatConfigOption) (model, effort *string) {
	for _, opt := range options {
		cat, id := strings.ToLower(strings.TrimSpace(opt.Category)), strings.ToLower(strings.TrimSpace(opt.ID))
		switch {
		case cat == "model" || id == "model":
			model = new(strings.TrimSpace(opt.Current.Select))
		case cat == "thought_level" || id == "thought_level" || id == "effort" || id == "reasoning_effort":
			effort = new(concreteChoice(opt.Current.Select))
		}
	}
	return model, effort
}

// concreteChoice drops a value that leaves the choice to the provider.
func concreteChoice(value string) string {
	value = strings.TrimSpace(value)
	if strings.EqualFold(value, "default") || strings.EqualFold(value, "auto") {
		return ""
	}
	return value
}

func (c *Controller) recordObservedFromOptions(ctx context.Context, options []ports.ChatConfigOption) {
	model, effort := extractObservedFromConfigOptions(options)
	if model == nil && effort == nil {
		return
	}
	c.observed.mu.Lock()
	defer c.observed.mu.Unlock()
	if !c.loadObservedLocked(ctx) {
		return
	}
	if model != nil {
		// Options keep naming the requested model after the provider substitutes another.
		if c.observed.reroutedTo != "" && *model == c.observed.reroutedFrom {
			*model = c.observed.reroutedTo
		} else {
			c.observed.reroutedFrom, c.observed.reroutedTo = "", ""
		}
		*model = concreteChoice(*model)
		if effort == nil {
			effort = new("")
		}
	}
	c.recordObservedLocked(ctx, model, effort)
}

// observeCommittedReroute runs after the event's transaction, whose write lock recordObservedLocked needs.
func (c *Controller) observeCommittedReroute(ctx context.Context, event ports.ChatEvent) {
	if event.Kind != ports.ChatEventModelRerouted || event.Reroute == nil || event.Reroute.ToModel == "" || c.reviewID != "" {
		return
	}
	c.observed.mu.Lock()
	defer c.observed.mu.Unlock()
	c.observed.reroutedFrom, c.observed.reroutedTo, c.observed.reroutedAt = event.Reroute.FromModel, event.Reroute.ToModel, c.now()
	c.recordObservedLocked(ctx, &event.Reroute.ToModel, nil)
}

// loadObservedLocked reads the last report once, with the reroute still in force from before this controller.
func (c *Controller) loadObservedLocked(ctx context.Context) bool {
	if c.observed.loaded {
		return true
	}
	last, err := c.store.ConversationObservedModel(ctx, c.conversation.ID)
	if err != nil {
		return false
	}
	c.observed.last, c.observed.loaded = last, true
	reroute := c.conversation.ModelReroute
	if reroute != nil && last != nil && c.observed.reroutedTo == "" && (last.Model == reroute.ToModel || reroute.At.After(last.ObservedAt)) {
		c.observed.reroutedFrom, c.observed.reroutedTo, c.observed.reroutedAt = reroute.FromModel, reroute.ToModel, reroute.At
	}
	return true
}

// recordObservedLocked stores a changed report; a nil model or effort keeps the last one.
func (c *Controller) recordObservedLocked(ctx context.Context, model, effort *string) {
	if !c.loadObservedLocked(ctx) {
		return
	}
	next := domain.ObservedModelReport{}
	if c.observed.last != nil {
		next = *c.observed.last
	}
	next.ObservedAt = c.now()
	if model != nil {
		next.Model = *model
	}
	if effort != nil {
		next.Effort = *effort
	}
	if last := c.observed.last; last == nil {
		if next.Model == "" && next.Effort == "" {
			return
		}
	} else if next.Model == last.Model && next.Effort == last.Effort && !c.observed.reroutedAt.After(last.ObservedAt) {
		return
	}
	if err := c.store.RecordObservedModel(ctx, c.conversation.ID, next.Model, next.Effort, next.ObservedAt); err == nil {
		c.observed.last = &next
	}
}

// startObservedTurn ends the last turn's reroute for a provider that names one each turn; others name it once per selection.
func (c *Controller) startObservedTurn(ctx context.Context) {
	if _, reportsOnce := c.conv.(ports.ChatConfigOptionController); reportsOnce || c.reviewID != "" {
		return
	}
	c.observed.mu.Lock()
	defer c.observed.mu.Unlock()
	c.observed.reroutedFrom, c.observed.reroutedTo = "", ""
	c.recordObservedLocked(ctx, new(""), nil)
}

// observeSentTurn records what the provider runs a turn with, so a member nobody opens still shows it.
func (c *Controller) observeSentTurn(ctx context.Context) {
	configurer, ok := c.conv.(ports.ChatConfigOptionController)
	if !ok || c.reviewID != "" {
		return
	}
	if options, err := configurer.ListConfigOptions(ctx); err == nil {
		c.recordObservedFromOptions(ctx, options)
	}
}

func (s *Service) hydrateObservedModel(ctx context.Context, conv *domain.ConversationRecord) {
	if conv.ID != "" {
		if obs, err := s.store.ConversationObservedModel(ctx, conv.ID); err == nil {
			conv.ObservedModel = obs
		}
	}
}
