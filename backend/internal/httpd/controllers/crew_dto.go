package controllers

// Fork addition (Crew): the bodies of the /projects/{id}/crew routes.

// CrewMemberIDParam names one member of a project's crew.
type CrewMemberIDParam struct {
	MemberID string `path:"memberId" description:"Crew member identifier, e.g. designer."`
}

// CrewMemberInput is one member as the app saves it. The daemon decides which
// members are built in.
type CrewMemberInput struct {
	ID           string   `json:"id" maxLength:"64" description:"Lowercase letters, digits and dashes; kept across renames."`
	Role         string   `json:"role" enum:"captain,member"`
	Name         string   `json:"name" maxLength:"40"`
	Look         string   `json:"look" maxLength:"32" description:"Colour and character, e.g. pink.arranger."`
	Description  string   `json:"description" maxLength:"200"`
	Instructions string   `json:"instructions" maxLength:"20000"`
	CallWhen     []string `json:"callWhen" description:"Hints that bring the member into a job, e.g. figma.com."`
	Access       string   `json:"access" enum:"writes,reads"`
	Harness      string   `json:"harness,omitempty" description:"The member's agent; empty uses the project's worker agent."`
	Model        string   `json:"model,omitempty" maxLength:"100"`
	ImportedFrom string   `json:"importedFrom,omitempty" maxLength:"300" description:"The agent file the member came from, e.g. .claude/agents/qa.md."`
}

// CrewMemberView is one member of a project's crew, in crew order.
type CrewMemberView struct {
	ID           string   `json:"id"`
	Role         string   `json:"role" enum:"captain,member"`
	Name         string   `json:"name"`
	Look         string   `json:"look"`
	Description  string   `json:"description"`
	Instructions string   `json:"instructions"`
	CallWhen     []string `json:"callWhen"`
	Access       string   `json:"access" enum:"writes,reads"`
	Harness      string   `json:"harness"`
	Model        string   `json:"model"`
	ImportedFrom string   `json:"importedFrom"`
}

// CrewResponse is a project's crew: what it saved, or the five defaults.
type CrewResponse struct {
	Members []CrewMemberView `json:"members"`
}

// ReplaceCrewRequest saves a project's whole crew; the list's order is the crew's.
type ReplaceCrewRequest struct {
	Members []CrewMemberInput `json:"members"`
}

// CrewAgentFileView is an agent defined in the project's .claude/agents.
type CrewAgentFileView struct {
	Path         string `json:"path"`
	Name         string `json:"name"`
	Description  string `json:"description"`
	Instructions string `json:"instructions"`
}

// CrewImportableResponse lists the agent files the crew can take in.
type CrewImportableResponse struct {
	Files []CrewAgentFileView `json:"files"`
}

// StartCrewMemberRequest is the optional first message for a member's session.
type StartCrewMemberRequest struct {
	Prompt string `json:"prompt,omitempty"`
}

// StartCrewMemberResponse names the member's new session, and the member a
// start by name found.
type StartCrewMemberResponse struct {
	SessionID string `json:"sessionId"`
	MemberID  string `json:"memberId"`
	Name      string `json:"name"`
}
