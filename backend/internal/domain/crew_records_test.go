package domain

import "testing"

func TestCrewRecordValidationAndUserSourceInvariant(t *testing.T) {
	if got := CrewRecordCode(CrewRecordDecision, 4); got != "D-4" {
		t.Fatalf("code = %q, want D-4", got)
	}
	if got := CrewRecordCode(CrewRecordChange, 2); got != "C-2" {
		t.Fatalf("code = %q, want C-2", got)
	}
	if got := CrewRecordCode(CrewRecordFeature, 7); got != "F-7" {
		t.Fatalf("code = %q, want F-7", got)
	}

	userDecision := CrewRecord{
		Kind: CrewRecordDecision, Title: "Keep single theme toggle", Status: "decided",
		DecidedBy: CrewDecidedByUser, SourceMessageID: "msg-1",
	}
	if err := ValidateCrewRecord(userDecision); err != nil {
		t.Fatalf("valid decision failed: %v", err)
	}
	missingSource := userDecision
	missingSource.SourceMessageID = ""
	if err := ValidateCrewRecord(missingSource); err == nil {
		t.Fatal("user decision without source message id should fail")
	}

	// Agent message cannot serve as source for a user decision.
	agentMsg := &CrewRoomMessage{ID: "msg-1", AuthorKind: CrewAuthorMember, AuthorID: "captain", Kind: CrewMessagePost}
	if err := ValidateUserDecisionSource(userDecision, agentMsg); err == nil {
		t.Fatal("agent post should not satisfy user decision source")
	}
	userMsg := &CrewRoomMessage{ID: "msg-1", AuthorKind: CrewAuthorUser, Kind: CrewMessagePost}
	if err := ValidateUserDecisionSource(userDecision, userMsg); err != nil {
		t.Fatalf("user post should satisfy user decision source: %v", err)
	}
	approvalMsg := &CrewRoomMessage{ID: "msg-2", AuthorKind: CrewAuthorUser, Kind: CrewMessageApproval}
	if err := ValidateUserDecisionSource(userDecision, approvalMsg); err != nil {
		t.Fatalf("approval message should satisfy user decision source: %v", err)
	}
}
