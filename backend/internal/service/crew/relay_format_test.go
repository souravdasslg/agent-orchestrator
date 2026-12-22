package crew

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

// The desktop app reads the same file in crew-relay-format.test.ts.
func TestRelayFormatIsTheOneTheDesktopAppReads(t *testing.T) {
	raw, err := os.ReadFile("testdata/relay_format.json")
	if err != nil {
		t.Fatal(err)
	}
	var want map[string]string
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	job := domain.CrewJob{ID: "job-1", Branch: "crew/demo", Pen: "builder", Seats: []domain.CrewJobSeat{
		{MemberID: "captain", State: domain.CrewSeatIdle},
		{MemberID: "builder", State: domain.CrewSeatWorking},
	}}
	room := formatRoomDelivery(job.ID, 7, "QA", "Tests fail.\n\n---\n\nSee the log.")
	handoff := formatHandoff(job, 8, "Designer", "Wire up the modal.")
	for name, got := range map[string]string{
		"room":          room,
		"handoff":       handoff,
		"withLiveState": formatLiveCrewStateHeader(job, domain.DefaultCrew(), time.Now()) + "\n" + formatRoomDelivery(job.ID, 9, "User", "Ship it"),
		"joined":        joinQueued([]domain.CrewPenQueueItem{{Message: room}, {Message: "And keep the border"}}, handoff),
	} {
		if got != want[name] {
			t.Errorf("%s =\n%q, want\n%q", name, got, want[name])
		}
	}
}
