// Fork addition (Crew). Durable PM records per project: decisions (D-n),
// changes (C-n), and features (F-n).
package domain

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

// CrewRecordKind distinguishes the three PM record ledgers.
type CrewRecordKind string

// PM record ledger kinds.
const (
	CrewRecordDecision CrewRecordKind = "decision"
	CrewRecordChange   CrewRecordKind = "change"
	CrewRecordFeature  CrewRecordKind = "feature"
)

// CrewDecidedBy names who finalized a decision record.
type CrewDecidedBy string

// Decision authority values.
const (
	CrewDecidedByNone CrewDecidedBy = ""
	CrewDecidedByUser CrewDecidedBy = "user"
	CrewDecidedByCrew CrewDecidedBy = "crew"
)

// CrewRecord is one durable project-scoped decision, change, or feature entry.
type CrewRecord struct {
	ID              string
	ProjectID       ProjectID
	Kind            CrewRecordKind
	Number          int
	Title           string
	Status          string
	Body            string
	Rationale       string
	Rejected        []string
	DoneWhen        []string
	DecidedBy       CrewDecidedBy
	SourceMessageID string
	JobID           string
	PRURL           string
	FeatureRefs     []string
	SupersededBy    string
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

// CrewRecordCode formats a stable human code like "D-1", "C-2", or "F-3".
func CrewRecordCode(kind CrewRecordKind, number int) string {
	switch kind {
	case CrewRecordDecision:
		return fmt.Sprintf("D-%d", number)
	case CrewRecordChange:
		return fmt.Sprintf("C-%d", number)
	case CrewRecordFeature:
		return fmt.Sprintf("F-%d", number)
	default:
		return fmt.Sprintf("%s-%d", kind, number)
	}
}

// ValidCrewRecordStatus reports whether status is valid for kind.
func ValidCrewRecordStatus(kind CrewRecordKind, status string) bool {
	switch kind {
	case CrewRecordDecision:
		return status == "proposed" || status == "decided" || status == "superseded"
	case CrewRecordChange:
		return status == "added" || status == "changed" || status == "fixed" || status == "removed" || status == "requested" || status == "deferred" || status == "dropped"
	case CrewRecordFeature:
		return status == "idea" || status == "planned" || status == "building" || status == "shipped" || status == "changed" || status == "retired"
	default:
		return false
	}
}

// ValidateCrewRecord validates a PM record's kind, title, status, and decided_by fields.
func ValidateCrewRecord(rec CrewRecord) error {
	title := strings.TrimSpace(rec.Title)
	if title == "" || utf8.RuneCountInString(title) > 200 {
		return invalidCrew("Record title must be 1 to 200 characters")
	}
	if !ValidCrewRecordStatus(rec.Kind, rec.Status) {
		return invalidCrew("Record kind %q does not allow status %q", rec.Kind, rec.Status)
	}
	switch rec.DecidedBy {
	case CrewDecidedByNone, CrewDecidedByUser, CrewDecidedByCrew:
	default:
		return invalidCrew("Unknown decided_by value %q", rec.DecidedBy)
	}
	if rec.Kind == CrewRecordDecision && rec.DecidedBy == CrewDecidedByUser && strings.TrimSpace(rec.SourceMessageID) == "" {
		return invalidCrew("A decision marked by the user needs a user message or approval as its source")
	}
	return nil
}

// ValidateUserDecisionSource enforces that a decision finalized by the user
// cites an actual message authored by the user or an approval message.
func ValidateUserDecisionSource(rec CrewRecord, source *CrewRoomMessage) error {
	if rec.Kind != CrewRecordDecision || rec.DecidedBy != CrewDecidedByUser {
		return nil
	}
	if source == nil {
		return invalidCrew("A decision marked by the user needs a user message or approval as its source")
	}
	if source.AuthorKind != CrewAuthorUser && source.Kind != CrewMessageApproval {
		return invalidCrew("A decision marked by the user cannot cite an agent message as its source")
	}
	return nil
}
