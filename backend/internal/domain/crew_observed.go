// Fork addition (Crew). Provider-observed model and effort facts, kept separate
// from user-configured choices so a newer provider report supersedes a stale
// reroute and blank settings never pass as observed truth.
package domain

import (
	"strings"
	"time"
)

// ObservedModelReport is the model and effort the provider last reported for a conversation.
type ObservedModelReport struct {
	Model      string    `json:"model,omitempty"`
	Effort     string    `json:"effort,omitempty"`
	ObservedAt time.Time `json:"observedAt"`
}

// SessionModelFacts groups configured settings, reroute, provider-observed report,
// and latest native transcript usage model for one session.
type SessionModelFacts struct {
	SessionID        SessionID
	ConfiguredModel  string
	ConfiguredEffort string
	ModelReroute     *ConversationModelReroute
	Observed         *ObservedModelReport
	UsageModel       string
}

// ResolveObservedModel picks the newest provider-reported model and effort:
// a newer ObservedModelReport beats a stale ModelReroute, and native transcript
// usage_model serves as a fallback before the first live config-option report.
func ResolveObservedModel(obs *ObservedModelReport, reroute *ConversationModelReroute, usageModel string) (model, effort string) {
	if obs != nil {
		effort = strings.TrimSpace(obs.Effort)
	}
	obsModel := ""
	if obs != nil {
		obsModel = strings.TrimSpace(obs.Model)
	}
	rerouteModel := ""
	if reroute != nil {
		rerouteModel = strings.TrimSpace(reroute.ToModel)
	}
	switch {
	case obsModel != "" && rerouteModel != "":
		if reroute.At.After(obs.ObservedAt) {
			model = rerouteModel
		} else {
			model = obsModel
		}
	case obsModel != "":
		model = obsModel
	case rerouteModel != "":
		model = rerouteModel
	default:
		model = strings.TrimSpace(usageModel)
	}
	return model, effort
}
