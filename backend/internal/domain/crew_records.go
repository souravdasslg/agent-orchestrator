// Fork addition (Crew). Durable PM records per project: decisions (D-n),
// changes (C-n), and features (F-n).
package domain

import "time"

// CrewRecordKind distinguishes the three PM record ledgers.
type CrewRecordKind string

const (
	CrewRecordDecision CrewRecordKind = "decision"
	CrewRecordChange   CrewRecordKind = "change"
	CrewRecordFeature  CrewRecordKind = "feature"
)

// CrewDecidedBy names who finalized a decision record.
type CrewDecidedBy string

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
