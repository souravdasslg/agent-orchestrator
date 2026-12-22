package controllers

// Fork addition (Crew): the bodies of the /projects/{id}/crew routes. The
// limits in the tags are the domain's (crew_test.go checks they agree).

import "github.com/aoagents/agent-orchestrator/backend/internal/domain"

// CrewMemberParam names one member of a project's crew.
type CrewMemberParam struct {
	Member string `path:"member" description:"A crew member's id or name, in any case, e.g. designer."`
}

// CrewMember is one member of a project's crew, as the app reads and saves it.
// Its fields line up with domain.CrewMember's, so each converts to the other.
type CrewMember struct {
	ID           string              `json:"id" maxLength:"64" description:"Lowercase letters, digits and dashes; kept across renames. Leave it empty on a new member: the daemon makes one from its name."`
	Role         domain.CrewRole     `json:"role" enum:"captain,member"`
	Name         string              `json:"name" maxLength:"40"`
	Look         string              `json:"look" maxLength:"32" description:"Colour and character, e.g. pink.arranger."`
	Description  string              `json:"description" maxLength:"200"`
	Instructions string              `json:"instructions" maxLength:"20000"`
	CallWhen     []string            `json:"callWhen" maxItems:"12" description:"Hints that bring the member into a job, e.g. figma.com."`
	Access       domain.CrewAccess   `json:"access" enum:"writes,reads"`
	Harness      domain.AgentHarness `json:"harness,omitempty" description:"The member's agent; empty uses the project's worker agent."`
	Model        string              `json:"model,omitempty" maxLength:"256"`
	Effort       string              `json:"effort,omitempty" maxLength:"64"`
	ImportedFrom string              `json:"importedFrom,omitempty" maxLength:"300" description:"The agent file the member came from, e.g. .claude/agents/qa.md."`
}

// CrewResponse is a project's crew: what it saved, or the six defaults.
type CrewResponse struct {
	Members []CrewMember `json:"members"`
}

// ReplaceCrewRequest saves a project's whole crew; the list's order is the crew's.
type ReplaceCrewRequest struct {
	Members []CrewMember `json:"members" maxItems:"24"`
}

// CrewAgentFileView is an agent defined in the project's .claude/agents.
type CrewAgentFileView struct {
	Path        string `json:"path"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

// CrewImportableResponse lists the agent files the crew can take in.
type CrewImportableResponse struct {
	Files []CrewAgentFileView `json:"files"`
}

// ImportCrewMemberRequest takes one agent file in as a new member.
type ImportCrewMemberRequest struct {
	Path string `json:"path" maxLength:"300" description:"The agent file, as the importable list names it, e.g. .claude/agents/qa.md."`
	Look string `json:"look" maxLength:"32" description:"The new member's colour and character; the app owns the palette."`
}

// StartCrewMemberRequest is the optional first message for a member's session.
type StartCrewMemberRequest struct {
	Prompt string `json:"prompt,omitempty" maxLength:"102400"`
}

// StartCrewMemberResponse names the member's new session, and the member a
// start by name found.
type StartCrewMemberResponse struct {
	SessionID string `json:"sessionId"`
	MemberID  string `json:"memberId"`
	Name      string `json:"name"`
}
