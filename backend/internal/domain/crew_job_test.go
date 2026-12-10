package domain

import (
	"reflect"
	"testing"
)

func TestCrewJobPhaseTransitions(t *testing.T) {
	allowed := [][2]CrewJobPhase{
		{CrewJobPhasePlanning, CrewJobPhaseAwaitingApproval},
		{CrewJobPhasePlanning, CrewJobPhaseCancelled},
		{CrewJobPhaseAwaitingApproval, CrewJobPhaseAwaitingApproval},
		{CrewJobPhaseAwaitingApproval, CrewJobPhaseRunning},
		{CrewJobPhaseAwaitingApproval, CrewJobPhaseCancelled},
		{CrewJobPhaseRunning, CrewJobPhaseDone},
		{CrewJobPhaseRunning, CrewJobPhaseCancelled},
	}
	for _, pair := range allowed {
		if !CanTransitionCrewJob(pair[0], pair[1]) {
			t.Errorf("CanTransitionCrewJob(%s, %s) = false, want true", pair[0], pair[1])
		}
	}
	forbidden := [][2]CrewJobPhase{
		{CrewJobPhasePlanning, CrewJobPhaseRunning},
		{CrewJobPhasePlanning, CrewJobPhaseDone},
		{CrewJobPhaseAwaitingApproval, CrewJobPhaseDone},
		{CrewJobPhaseDone, CrewJobPhaseRunning},
		{CrewJobPhaseDone, CrewJobPhaseCancelled},
		{CrewJobPhaseCancelled, CrewJobPhaseRunning},
	}
	for _, pair := range forbidden {
		if CanTransitionCrewJob(pair[0], pair[1]) {
			t.Errorf("CanTransitionCrewJob(%s, %s) = true, want false", pair[0], pair[1])
		}
	}
}

func TestCrewJobTitleAndBranchDerivation(t *testing.T) {
	input := "Dark mode for the editor. Design: https://www.figma.com/design/EXAMPLE/editor?node-id=4-21"
	if got := CrewJobTitleFromInput(input); got != "Dark mode for the editor." {
		t.Fatalf("CrewJobTitleFromInput = %q", got)
	}
	if got := CrewJobBranchFromTitle("Dark mode for the editor."); got != "crew/dark-mode-for-the-editor" {
		t.Fatalf("CrewJobBranchFromTitle = %q", got)
	}
	if got := CrewJobBranchFromTitle("!!!"); got != "crew/job" {
		t.Fatalf("CrewJobBranchFromTitle fallback = %q", got)
	}
	links := ExtractCrewLinks(input + " https://github.com/org/repo/issues/1 https://example.com/spec")
	want := []CrewLink{
		{URL: "https://www.figma.com/design/EXAMPLE/editor?node-id=4-21", Kind: CrewLinkFigma},
		{URL: "https://github.com/org/repo/issues/1", Kind: CrewLinkGitHub},
		{URL: "https://example.com/spec", Kind: CrewLinkOther},
	}
	if !reflect.DeepEqual(links, want) {
		t.Fatalf("ExtractCrewLinks = %+v, want %+v", links, want)
	}
}

func TestExtractCrewMentions(t *testing.T) {
	crew := append(DefaultCrew(), CrewMember{ID: "docs-writer", Name: "Docs writer"})
	ids, all := ExtractCrewMentions("@Builder and @Docs writer please check email@qa.com and @PM!", crew)
	if all {
		t.Fatal("mentionAll = true, want false")
	}
	if !reflect.DeepEqual(ids, []string{"builder", "docs-writer", "pm"}) {
		t.Fatalf("mentions = %v", ids)
	}
	ids, all = ExtractCrewMentions("@all heads up, @qa verify", crew)
	if !all || !reflect.DeepEqual(ids, []string{"qa"}) {
		t.Fatalf("mentions with @all = %v, all=%v", ids, all)
	}
}

func TestValidateCrewPlanTaskAndWait(t *testing.T) {
	if err := ValidateCrewPlan(CrewPlan{}); err == nil {
		t.Fatal("empty plan should fail")
	}
	if err := ValidateCrewPlan(CrewPlan{Summary: "Plan", Steps: []string{"Step 1"}}); err != nil {
		t.Fatalf("valid plan failed: %v", err)
	}
	if err := ValidateCrewTask(CrewTask{Title: "Add switch", State: CrewTaskPending}); err != nil {
		t.Fatalf("valid task failed: %v", err)
	}
	if err := ValidateCrewTask(CrewTask{Title: "Add switch", State: "unknown"}); err == nil {
		t.Fatal("unknown task state should fail")
	}
	if err := ValidateCrewSeatWait(&CrewSeatWait{Kind: CrewWaitPen}); err == nil {
		t.Fatal("pen wait without AfterMemberID should fail")
	}
	if err := ValidateCrewSeatWait(&CrewSeatWait{Kind: CrewWaitPen, AfterMemberID: "builder"}); err != nil {
		t.Fatalf("valid pen wait failed: %v", err)
	}
}

func TestValidateCrewJobTitleAndArchive(t *testing.T) {
	got, err := ValidateCrewJobTitle("  Editor dark mode  ")
	if err != nil || got != "Editor dark mode" {
		t.Fatalf("ValidateCrewJobTitle trim = %q, %v", got, err)
	}
	if _, err := ValidateCrewJobTitle("   "); err == nil {
		t.Fatal("blank title should fail")
	}
	exact80 := ""
	for range MaxCrewJobTitleLength {
		exact80 += "é"
	}
	if got, err := ValidateCrewJobTitle(exact80); err != nil || got != exact80 {
		t.Fatalf("80-rune title failed: %v", err)
	}
	if _, err := ValidateCrewJobTitle(exact80 + "!"); err == nil {
		t.Fatal("81-rune title should fail")
	}

	for _, open := range []CrewJobPhase{CrewJobPhasePlanning, CrewJobPhaseAwaitingApproval, CrewJobPhaseRunning} {
		if CanArchiveCrewJob(open) {
			t.Errorf("CanArchiveCrewJob(%s) = true, want false", open)
		}
	}
	for _, closed := range []CrewJobPhase{CrewJobPhaseDone, CrewJobPhaseCancelled} {
		if !CanArchiveCrewJob(closed) {
			t.Errorf("CanArchiveCrewJob(%s) = false, want true", closed)
		}
	}
}
