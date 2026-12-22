// Fork addition (Crew). The model and effort a provider reports, apart from what the user configured.
package domain

import (
	"cmp"
	"time"
)

// ObservedModelReport is the model and effort the provider last reported for a conversation.
type ObservedModelReport struct {
	Model      string    `json:"model,omitempty"`
	Effort     string    `json:"effort,omitempty"`
	ObservedAt time.Time `json:"observedAt"`
}

// SessionModelFacts groups what is configured, reported and used as one session's model.
type SessionModelFacts struct {
	ConfiguredModel  string
	ConfiguredEffort string
	ModelReroute     *ConversationModelReroute
	Observed         *ObservedModelReport
	UsageModel       string
}

// ResolveObservedModel picks the reported model and effort; a reroute newer than obs wins, and usageModel fills a missing model.
func ResolveObservedModel(obs *ObservedModelReport, reroute *ConversationModelReroute, usageModel string) (model, effort string) {
	model = usageModel
	if obs != nil {
		model, effort = cmp.Or(obs.Model, usageModel), obs.Effort
	}
	if reroute != nil && reroute.ToModel != "" && (obs == nil || reroute.At.After(obs.ObservedAt)) {
		model = reroute.ToModel
	}
	return model, effort
}
