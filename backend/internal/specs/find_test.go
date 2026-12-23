// Fork addition (Specs): agents find rules by words and files, read them short or exact, and see which ones the code moved past.
package specs_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

var wallSpec = strings.ReplaceAll(`---
id: F-1
title: Wall
status: shipped
---

## Summary

Shows every note on one wall.

## Requirements

- R-1 Notes load from the saved list. If the list is broken, the wall starts empty (~src/wall.ts~).
- R-2 Dragging a note saves its place when the pointer lifts (~src/drag/move.ts~).
- R-3 The wall never scrolls sideways.
`, "~", "`")

var shareSpec = strings.ReplaceAll(`---
id: F-2
title: Sharing
status: shipped
---

## Requirements

- R-1 A shared link opens the wall read-only (~src/share.ts~).
`, "~", "`")

func TestAgentsFindRulesByFileAndWords(t *testing.T) {
	ctx := context.Background()
	st, svc, _ := newSpecProject(t)
	createSpec(t, svc, specs.CreateSpecInput{Area: "app", Raw: wallSpec})
	createSpec(t, svc, specs.CreateSpecInput{Area: "app", Raw: shareSpec})
	sess := seedSpecSession(t, st, "sess-find", "proj-spec", domain.SessionMetadata{}, time.Now().UTC())

	find := func(in specs.FindInput) map[string][]string {
		found, err := svc.ListSessionSpecs(ctx, sess.ID, in)
		require.NoError(t, err)
		out := map[string][]string{}
		for _, f := range found {
			for _, r := range f.Matches {
				out[f.FeatureID] = append(out[f.FeatureID], r.ID)
			}
		}
		return out
	}
	require.Equal(t, map[string][]string{"F-1": {"R-1"}}, find(specs.FindInput{Files: []string{"/work/copy/src/wall.ts"}}))
	require.Equal(t, map[string][]string{"F-1": {"R-1", "R-2"}, "F-2": {"R-1"}}, find(specs.FindInput{Files: []string{"src/"}}))
	require.Empty(t, find(specs.FindInput{Files: []string{"src/small-wall.ts"}}))
	require.Equal(t, map[string][]string{"F-1": {"R-2", "R-1"}}, find(specs.FindInput{Words: "what does dragging a note do"}))
	require.Equal(t, map[string][]string{"F-2": {"R-1"}}, find(specs.FindInput{Words: "wall", Files: []string{"src/share.ts"}}))
	require.Empty(t, find(specs.FindInput{Words: "payments"}))

	short, err := svc.GetSessionSpec(ctx, sess.ID, "f-1", specs.ReadInput{})
	require.NoError(t, err)
	require.Contains(t, short.Content, "- R-1 Notes load from the saved list\n")
	require.NotContains(t, short.Content, "starts empty")
	exact, err := svc.GetSessionSpec(ctx, sess.ID, "F-1", specs.ReadInput{Rules: []string{"r-1"}})
	require.NoError(t, err)
	require.Equal(t, "- R-1 Notes load from the saved list. If the list is broken, the wall starts empty (`src/wall.ts`).\n", exact.Content)
	_, err = svc.GetSessionSpec(ctx, sess.ID, "F-1", specs.ReadInput{Rules: []string{"R-9"}})
	requireCode(t, err, "SPEC_RULE_NOT_FOUND")

	require.Equal(t, map[string]string{"F-1 R-3": "The wall never scrolls sideways."}, svc.RuleTexts(ctx, "proj-spec", []string{"F-1 R-3", "F-1 R-9", "F-9 R-1"}))
}

func TestMergedCodeMarksTheRulesThatNameIt(t *testing.T) {
	ctx := context.Background()
	st, svc, _ := newSpecProject(t)
	dir := t.TempDir()
	addProject(t, st, "proj-code", dir)
	git := func(when time.Time, args ...string) {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", dir, "-c", "user.name=t", "-c", "user.email=t@t"}, args...)...)
		cmd.Env = append(os.Environ(), "GIT_COMMITTER_DATE="+when.Format(time.RFC3339), "GIT_AUTHOR_DATE="+when.Format(time.RFC3339))
		out, err := cmd.CombinedOutput()
		require.NoError(t, err, string(out))
	}
	change := func(when time.Time, file string) {
		t.Helper()
		require.NoError(t, os.MkdirAll(filepath.Dir(filepath.Join(dir, file)), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(dir, file), []byte(when.String()+file), 0o644))
		git(when, "add", file)
		git(when, "commit", "-qm", file)
	}
	marked := func() []string {
		t.Helper()
		require.NoError(t, svc.CheckCode(ctx, "proj-code"))
		tree, err := svc.GetTree(ctx, "proj-code")
		require.NoError(t, err)
		var out []string
		for _, f := range tree.Features {
			for _, s := range f.RequirementStates {
				if s.State == "recheck" {
					out = append(out, f.FeatureID+" "+s.RequirementID+": "+s.RecheckReason)
				}
			}
		}
		return out
	}

	now := time.Now().UTC()
	git(now, "init", "-qb", "main")
	change(now.Add(-time.Hour), "src/wall.ts")
	_, err := svc.CreateFeature(ctx, "proj-code", specs.CreateSpecInput{Area: "app", Raw: wallSpec}, secret)
	require.NoError(t, err)
	require.Empty(t, marked(), "the first look only remembers where the branch is")

	git(now, "checkout", "-qb", "work")
	change(now.Add(time.Hour), "src/wall.ts")
	require.Empty(t, marked(), "unmerged work does not count")
	git(now, "checkout", "-q", "main")
	change(now.Add(-time.Minute), "src/drag/move.ts")
	require.Empty(t, marked(), "the rule was written after this change")
	git(now.Add(time.Hour), "merge", "-q", "--no-edit", "work")
	require.Equal(t, []string{"F-1 R-1: src/wall.ts changed"}, marked())

	sess := seedSpecSession(t, st, "sess-drift", "proj-code", domain.SessionMetadata{}, now)
	short, err := svc.GetSessionSpec(ctx, sess.ID, "F-1", specs.ReadInput{})
	require.NoError(t, err)
	require.Contains(t, short.Content, "check the code: R-1 (src/wall.ts changed)")

	require.NoError(t, svc.DismissRecheck(ctx, "proj-code", specs.DismissRecheckInput{FeatureID: "F-1"}, secret))
	require.Empty(t, marked())
	tree, err := svc.GetTree(ctx, "proj-code")
	require.NoError(t, err)
	require.Equal(t, "unchecked", tree.Features[0].RequirementStates[0].State, "nothing proved this rule")
}

func TestNewerProposalReplacesTheAuthorsOlderOne(t *testing.T) {
	ctx := context.Background()
	st, svc, _ := newSpecProject(t)
	createSpec(t, svc, specs.CreateSpecInput{Area: "app", Raw: wallSpec})
	createSpec(t, svc, specs.CreateSpecInput{Area: "app", Raw: shareSpec})
	mine := seedSpecSession(t, st, "sess-one", "proj-spec", domain.SessionMetadata{}, time.Now().UTC())
	other := seedSpecSession(t, st, "sess-two", "proj-spec", domain.SessionMetadata{}, time.Now().UTC())
	propose := func(by domain.SessionID, id, text string) string {
		t.Helper()
		p, err := svc.ProposeSpec(ctx, by, specs.ProposeSpecInput{FeatureID: id, Content: text})
		require.NoError(t, err)
		return p.ID
	}
	propose(mine.ID, "F-1", wallSpec+"- R-4 First try.\n")
	want := []string{
		propose(mine.ID, "F-1", wallSpec+"- R-4 Second try.\n"),
		propose(mine.ID, "F-2", shareSpec+"- R-2 Another feature.\n"),
		propose(other.ID, "F-1", wallSpec+"- R-4 Someone else.\n"),
	}
	pending, err := svc.ListProposals(ctx, "proj-spec", "pending")
	require.NoError(t, err)
	var got []string
	for _, p := range pending {
		got = append(got, p.ID)
	}
	require.ElementsMatch(t, want, got)
}
