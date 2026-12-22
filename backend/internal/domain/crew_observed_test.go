package domain

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

func TestAReroutedModelLastsUntilANewerProviderReport(t *testing.T) {
	at := time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)
	reroute := &ConversationModelReroute{ToModel: "gpt-6-mini", At: at}
	report := func(model string, after time.Duration) *ObservedModelReport {
		return &ObservedModelReport{Model: model, ObservedAt: at.Add(after)}
	}
	for name, tc := range map[string]struct {
		observed *ObservedModelReport
		want     string
	}{
		"no report yet":          {nil, "gpt-6-mini"},
		"older report":           {report("gpt-6.3", -time.Minute), "gpt-6-mini"},
		"newer report":           {report("gpt-6.3", time.Minute), "gpt-6.3"},
		"newer report, no model": {report("", time.Minute), "gpt-used"},
	} {
		if got, _ := ResolveObservedModel(tc.observed, reroute, "gpt-used"); got != tc.want {
			t.Errorf("%s: model = %q, want %q", name, got, tc.want)
		}
	}
}

// The app reads the same cases, so both show the same model.
func TestObservedModelRuleSharedWithTheApp(t *testing.T) {
	raw, err := os.ReadFile("testdata/crew_observed_model.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name     string
		Observed *ObservedModelReport
		Reroute  *ConversationModelReroute
		Want     struct{ Model, Effort string }
	}
	if err := json.Unmarshal(raw, &cases); err != nil || len(cases) == 0 {
		t.Fatalf("%d cases, err = %v", len(cases), err)
	}
	for _, tc := range cases {
		if model, effort := ResolveObservedModel(tc.Observed, tc.Reroute, ""); model != tc.Want.Model || effort != tc.Want.Effort {
			t.Errorf("%s: got %q %q, want %q %q", tc.Name, model, effort, tc.Want.Model, tc.Want.Effort)
		}
	}
}
