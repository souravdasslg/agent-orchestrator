package controllers

// Fork addition (Crew): request and response DTOs for crew profile (rules +
// pinned context), crew memory notes, and copying crew configuration.

import "github.com/aoagents/agent-orchestrator/backend/internal/domain"

// CrewMemoryNoteIDParam identifies one crew memory note in a URL path.
type CrewMemoryNoteIDParam struct {
	NoteID string `path:"noteId" description:"A crew memory note id."`
}

// CrewMemoryQuery filters the memory list endpoint.
type CrewMemoryQuery struct {
	Archived string `query:"archived" description:"Set to 1 or true to include archived notes."`
}

// CrewContextItemView is one pinned file or link on a project's crew profile.
type CrewContextItemView struct {
	ID       string                 `json:"id" maxLength:"64"`
	Kind     domain.CrewContextKind `json:"kind" enum:"file,link"`
	Title    string                 `json:"title" maxLength:"80"`
	Target   string                 `json:"target" maxLength:"500"`
	Note     string                 `json:"note,omitempty" maxLength:"300"`
	LinkKind domain.CrewLinkKind    `json:"linkKind,omitempty" enum:"figma,github,other"`
}

// CrewContextItemInput creates or updates one pinned context item.
type CrewContextItemInput struct {
	ID     string                 `json:"id,omitempty" maxLength:"64"`
	Kind   domain.CrewContextKind `json:"kind" enum:"file,link"`
	Title  string                 `json:"title" maxLength:"80"`
	Target string                 `json:"target" maxLength:"500"`
	Note   string                 `json:"note,omitempty" maxLength:"300"`
}

// CrewProfileResponse returns a project's crew rules and pinned context.
type CrewProfileResponse struct {
	Instructions string                `json:"instructions" maxLength:"20000"`
	Context      []CrewContextItemView `json:"context" maxItems:"24"`
	UpdatedAt    string                `json:"updatedAt,omitempty"`
}

// PutCrewProfileRequest replaces a project's crew rules and pinned context.
type PutCrewProfileRequest struct {
	Instructions string                 `json:"instructions" maxLength:"20000"`
	Context      []CrewContextItemInput `json:"context" maxItems:"24"`
}

// CrewMemoryNoteView is one numbered (M-n) crew memory note.
type CrewMemoryNoteView struct {
	ID               string                  `json:"id"`
	ProjectID        string                  `json:"projectId"`
	Number           int                     `json:"number"`
	Code             string                  `json:"code"`
	Text             string                  `json:"text" maxLength:"1000"`
	Source           domain.CrewMemorySource `json:"source" enum:"user,pm"`
	SourceRecordID   string                  `json:"sourceRecordId,omitempty"`
	SourceRecordCode string                  `json:"sourceRecordCode,omitempty"`
	JobID            string                  `json:"jobId,omitempty"`
	Pinned           bool                    `json:"pinned"`
	Archived         bool                    `json:"archived"`
	CreatedAt        string                  `json:"createdAt"`
	UpdatedAt        string                  `json:"updatedAt"`
}

// CrewMemoryResponse lists crew memory notes for a project.
type CrewMemoryResponse struct {
	Notes []CrewMemoryNoteView `json:"notes"`
}

// CreateCrewMemoryRequest adds one crew memory note (user or PM seat).
type CreateCrewMemoryRequest struct {
	Text           string `json:"text" maxLength:"1000"`
	SourceRecordID string `json:"sourceRecordId,omitempty" description:"Optional PM record id or code (e.g. D-3)."`
	JobID          string `json:"jobId,omitempty"`
	Pinned         bool   `json:"pinned,omitempty"`
}

// UpdateCrewMemoryRequest edits text, pinned, or archived flags on a memory note.
type UpdateCrewMemoryRequest struct {
	Text     *string `json:"text,omitempty" maxLength:"1000"`
	Pinned   *bool   `json:"pinned,omitempty"`
	Archived *bool   `json:"archived,omitempty"`
}

// CopyCrewRequest copies selected parts (members, rules, context) from another project.
type CopyCrewRequest struct {
	FromProjectID string   `json:"fromProjectId"`
	Parts         []string `json:"parts" description:"Subset of members, rules, context. Memory is never copied."`
}

// CopyCrewResponse returns the destination project's members and profile after copying.
type CopyCrewResponse struct {
	Members []CrewMember        `json:"members"`
	Profile CrewProfileResponse `json:"profile"`
}
