//go:build e2e

package cli_test

// Fork addition (Crew): the built binary lists a fresh project's crew from a
// real daemon in an isolated data folder.

import (
	"os/exec"
	"testing"
)

func TestE2E_CrewListOnAFreshProject(t *testing.T) {
	e := newEnv(t)
	e.startDaemon(t)

	repo := t.TempDir()
	for _, args := range [][]string{
		{"init", "-q", "-b", "main"},
		{"-c", "user.name=Dev", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "init"},
	} {
		if out, err := exec.Command("git", append([]string{"-C", repo}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	if out, code := e.run(t, "project", "add", "--path", repo, "--id", "crewdemo", "--default-branch", "main"); code != 0 {
		t.Fatalf("project add: exit %d\n%s", code, out)
	}

	out, code := e.run(t, "crew", "ls", "--project", "crewdemo")
	if code != 0 {
		t.Fatalf("crew ls: exit %d\n%s", code, out)
	}
	for _, want := range []string{"crew of crewdemo", "Captain (Captain)", "Designer", "Builder", "QA", "Reviewer", "PM", "figma.com"} {
		mustContain(t, out, want)
	}

	// Verify PM records round-trip on the real daemon binary.
	out, code = e.run(t, "crew", "decide", "--project", "crewdemo", "--title", "Ship Phase 3", "--why", "Verified e2e", "--by", "crew")
	if code != 0 {
		t.Fatalf("crew decide: exit %d\n%s", code, out)
	}
	mustContain(t, out, "D-1 (decided): Ship Phase 3")

	out, code = e.run(t, "crew", "decisions", "--project", "crewdemo")
	if code != 0 {
		t.Fatalf("crew decisions: exit %d\n%s", code, out)
	}
	mustContain(t, out, "D-1")

	// `ao crew job approve` must not exist on the built CLI binary.
	_, code = e.run(t, "crew", "job", "approve", "job-1")
	if code == 0 {
		t.Fatalf("expected `ao crew job approve` to exit non-zero")
	}
}
