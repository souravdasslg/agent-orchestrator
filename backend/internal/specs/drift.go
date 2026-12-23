// Fork addition (Specs): marks rules to check again when a file they name changed on the project's default branch.
package specs

import (
	"context"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

const (
	codeCheckEvery   = 30 * time.Second
	codeCheckTimeout = 30 * time.Second
)

type codeChecks struct {
	mu   sync.Mutex
	last map[string]time.Time
}

// WithCodeChecks compares the rules with changed code whenever specs are read.
func WithCodeChecks() ServiceOption {
	return func(s *Service) { s.codeChecks = &codeChecks{last: map[string]time.Time{}} }
}

func (s *Service) checkCodeSoon(ctx context.Context, projectID string) {
	if s.codeChecks == nil {
		return
	}
	s.codeChecks.mu.Lock()
	now := s.now()
	due := now.Sub(s.codeChecks.last[projectID]) >= codeCheckEvery
	if due {
		s.codeChecks.last[projectID] = now
	}
	s.codeChecks.mu.Unlock()
	if !due {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), codeCheckTimeout)
		defer cancel()
		if err := s.CheckCode(ctx, projectID); err != nil {
			slog.DebugContext(ctx, "could not compare specs with the code", "project", projectID, "error", err)
		}
	}()
}

// CheckCode marks the rules that name a file changed on the default branch since the last look.
// Work that is not merged yet does not count, and neither do changes older than the rule or its last check.
func (s *Service) CheckCode(ctx context.Context, projectID string) error {
	proj, err := s.requireProject(ctx, projectID)
	if err != nil {
		return err
	}
	pid := domain.ProjectID(projectID)
	head, err := defaultBranchHead(ctx, proj)
	if err != nil {
		return err
	}
	seen, err := s.store.GetSpecCodeCheck(ctx, pid)
	if err != nil || seen == head {
		return err
	}
	if _, err := gitexec.Run(ctx, proj.Path, "cat-file", "-e", seen+"^{commit}"); seen == "" || err != nil {
		return s.store.SetSpecCodeCheck(ctx, pid, head, s.now())
	}
	changed, err := changedFiles(ctx, proj.Path, seen, head)
	if err != nil || len(changed) == 0 {
		return err
	}
	marks, err := s.rulesToCheck(ctx, pid, changed)
	if err != nil {
		return err
	}
	for _, st := range marks {
		if err := s.store.UpsertSpecRequirementState(ctx, st); err != nil {
			return err
		}
	}
	if err := s.store.SetSpecCodeCheck(ctx, pid, head, s.now()); err != nil {
		return err
	}
	if len(marks) > 0 {
		s.publish(projectID)
	}
	return nil
}

func (s *Service) rulesToCheck(ctx context.Context, pid domain.ProjectID, changed map[string]time.Time) ([]store.SpecRequirementState, error) {
	specs, err := s.currentSpecs(ctx, pid)
	if err != nil {
		return nil, err
	}
	states := s.requirementStatesByKey(ctx, pid)
	var out []store.SpecRequirementState
	for _, spec := range specs {
		if spec.doc.Status == StatusRetired {
			continue
		}
		for _, r := range spec.doc.Requirements {
			st, known := states[spec.FeatureID+" "+r.ID]
			if known && st.State == "recheck" {
				continue
			}
			var files []string
			for _, name := range RuleFiles(r.Text) {
				if when, ok := lastChange(changed, name); ok && when.After(spec.CreatedAt) && when.After(st.UpdatedAt) {
					files = append(files, name)
				}
			}
			if len(files) == 0 {
				continue
			}
			st.ProjectID, st.FeatureID, st.RequirementID = pid, spec.FeatureID, r.ID
			st.State, st.RecheckReason, st.UpdatedAt = "recheck", strings.Join(files, ", ")+" changed", s.now()
			out = append(out, st)
		}
	}
	return out, nil
}

// lastChange finds the file a rule names. A bare file name only counts when one changed file has it.
func lastChange(changed map[string]time.Time, name string) (time.Time, bool) {
	name = strings.TrimPrefix(name, "./")
	if when, ok := changed[name]; ok {
		return when, true
	}
	var when time.Time
	found := 0
	for file, at := range changed {
		if strings.HasSuffix(file, "/"+name) || strings.HasSuffix(name, "/"+file) {
			when = at
			found++
		}
	}
	return when, found == 1 && !commonFileNames[name]
}

var commonFileNames = map[string]bool{
	"index.ts": true, "index.tsx": true, "index.js": true, "main.go": true, "main.ts": true, "package.json": true, "README.md": true, "types.ts": true, "doc.go": true, "__init__.py": true, "mod.rs": true,
}

// changedFiles returns each file changed between two commits with the time of its last commit.
func changedFiles(ctx context.Context, repo, from, to string) (map[string]time.Time, error) {
	out, err := gitexec.Run(ctx, repo, "log", "--format=@%ct", "--name-only", "--no-renames", from+".."+to)
	if err != nil {
		return nil, err
	}
	files := map[string]time.Time{}
	var when time.Time
	for line := range strings.Lines(out) {
		line = strings.TrimSpace(line)
		if stamp, ok := strings.CutPrefix(line, "@"); ok {
			if secs, err := strconv.ParseInt(stamp, 10, 64); err == nil {
				when = time.Unix(secs, 0)
				continue
			}
		}
		if line != "" && when.After(files[line]) {
			files[line] = when
		}
	}
	return files, nil
}

// defaultBranchHead is the newest commit of the default branch, whether it was merged here or on the remote.
func defaultBranchHead(ctx context.Context, proj domain.ProjectRecord) (string, error) {
	branch := strings.TrimPrefix(strings.TrimSpace(proj.Config.DefaultBranch), "origin/")
	if branch == "" || branch == domain.DefaultBranchAuto {
		out, err := gitexec.Run(ctx, proj.Path, "symbolic-ref", "--short", "refs/remotes/origin/HEAD")
		if branch = strings.TrimPrefix(strings.TrimSpace(out), "origin/"); err != nil {
			branch = "main"
			if _, err := commitOf(ctx, proj.Path, "refs/heads/main"); err != nil {
				branch = "master"
			}
		}
	}
	// The remote's branch counts unless this computer has everything on it and maybe more.
	if remote, err := commitOf(ctx, proj.Path, "refs/remotes/origin/"+branch); err == nil && !contains(ctx, proj.Path, "refs/heads/"+branch, remote) {
		return remote, nil
	}
	return commitOf(ctx, proj.Path, "refs/heads/"+branch)
}

func contains(ctx context.Context, repo, ref, commit string) bool {
	_, err := gitexec.Run(ctx, repo, "merge-base", "--is-ancestor", commit, ref)
	return err == nil
}

func commitOf(ctx context.Context, repo, ref string) (string, error) {
	out, err := gitexec.Run(ctx, repo, "rev-parse", "--verify", "--quiet", ref+"^{commit}")
	return strings.TrimSpace(out), err
}
