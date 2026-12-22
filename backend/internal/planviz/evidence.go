// Fork addition (Plans): step evidence window queries, command/CI check matching, and gate notifications.
package planviz

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

const maxStepEvidenceItems = 50

// StepEvidenceItem defines the StepEvidenceItem type.
type StepEvidenceItem struct {
	Kind      string    `json:"kind" enum:"check,command,file,commit"`
	Title     string    `json:"title"`
	Subtitle  string    `json:"subtitle,omitempty"`
	Status    string    `json:"status,omitempty"`
	Timestamp time.Time `json:"timestamp"`
	Command   string    `json:"command,omitempty"`
	ExitCode  *int      `json:"exitCode,omitempty"`
	Path      string    `json:"path,omitempty"`
	Additions int       `json:"additions,omitempty"`
	Deletions int       `json:"deletions,omitempty"`
	CommitSHA string    `json:"commitSha,omitempty"`
	URL       string    `json:"url,omitempty"`
}

// StepEvidenceResponse defines the StepEvidenceResponse type.
type StepEvidenceResponse struct {
	PlanID       string             `json:"planId"`
	StepID       string             `json:"stepId"`
	SessionID    string             `json:"sessionId,omitempty"`
	StartedAt    *time.Time         `json:"startedAt,omitempty"`
	EndedAt      *time.Time         `json:"endedAt,omitempty"`
	CostNanos    int64              `json:"costNanos"`
	InputTokens  int64              `json:"inputTokens"`
	OutputTokens int64              `json:"outputTokens"`
	Items        []StepEvidenceItem `json:"items"`
}

// GateOwnerNotifier defines the GateOwnerNotifier type.
type GateOwnerNotifier func(ctx context.Context, plan domain.StructuredPlan, step domain.StructuredPlanStep, ownerSessionID domain.SessionID, message string)

// SetGateOwnerNotifier implements the SetGateOwnerNotifier operation.
func (s *Service) SetGateOwnerNotifier(fn GateOwnerNotifier) {
	s.onGateNotice = fn
}

func (s *Service) resolveStepOwnerSession(ctx context.Context, plan domain.StructuredPlan, step domain.StructuredPlanStep) domain.SessionID {
	if plan.CrewJobID != "" && step.Owner != "" {
		if job, ok, err := s.store.GetCrewJob(ctx, plan.CrewJobID); err == nil && ok {
			if seat, hasSeat := job.SeatFor(step.Owner); hasSeat && seat.SessionID != "" {
				return seat.SessionID
			}
		}
	}
	return plan.SessionID
}

// GetStepEvidence implements the GetStepEvidence operation.
func (s *Service) GetStepEvidence(ctx context.Context, planID, stepID string) (StepEvidenceResponse, error) {
	if s.store == nil {
		return StepEvidenceResponse{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	plan, ok, err := s.store.GetStructuredPlan(ctx, planID)
	if err != nil {
		return StepEvidenceResponse{}, err
	}
	if !ok {
		return StepEvidenceResponse{}, apierr.NotFound("PLAN_NOT_FOUND", fmt.Sprintf("Unknown plan %q", planID))
	}
	var step *domain.StructuredPlanStep
	for i := range plan.Steps {
		if plan.Steps[i].ID == stepID {
			step = &plan.Steps[i]
			break
		}
	}
	if step == nil {
		return StepEvidenceResponse{}, apierr.NotFound("PLAN_STEP_NOT_FOUND", fmt.Sprintf("Unknown step %q", stepID))
	}

	ownerSession := s.resolveStepOwnerSession(ctx, plan, *step)
	now := s.now().UTC()
	since := plan.CreatedAt
	if step.StartedAt != nil {
		since = *step.StartedAt
	}
	until := now
	if step.CheckedAt != nil {
		until = *step.CheckedAt
	} else if step.RanAt != nil {
		until = *step.RanAt
	}

	resp := StepEvidenceResponse{
		PlanID:    plan.ID,
		StepID:    step.ID,
		SessionID: string(ownerSession),
		StartedAt: step.StartedAt,
		EndedAt:   &until,
		Items:     []StepEvidenceItem{},
	}

	// 1. Check results recorded on the step itself.
	for _, ck := range step.Checks {
		if ck.Evidence == nil && ck.State == domain.PlanCheckPending {
			continue
		}
		ts := until
		var exitCode *int
		subtitle := string(ck.State)
		if ck.Evidence != nil {
			if ck.Evidence.EndedAt != nil {
				ts = *ck.Evidence.EndedAt
			}
			exitCode = ck.Evidence.ExitCode
			parts := []string{}
			if ck.Evidence.ReportedValue != "" {
				parts = append(parts, ck.Evidence.ReportedValue)
			}
			if ck.Limit != "" {
				parts = append(parts, "limit "+ck.Limit)
			}
			if len(parts) > 0 {
				subtitle = strings.Join(parts, " · ")
			}
		}
		st := ""
		switch ck.State {
		case domain.PlanCheckChecked, domain.PlanCheckAccepted:
			st = "pass"
		case domain.PlanCheckFailed:
			st = "fail"
		case domain.PlanCheckRan:
			st = "run"
		}
		resp.Items = append(resp.Items, StepEvidenceItem{
			Kind:      "check",
			Title:     "Check: " + ck.Text,
			Subtitle:  subtitle,
			Status:    st,
			Timestamp: ts,
			ExitCode:  exitCode,
		})
	}

	if ownerSession == "" {
		return resp, nil
	}

	// 2. Command activities in window.
	cmds, err := s.store.ListSessionCommandActivitiesInWindow(ctx, ownerSession, since, until, maxStepEvidenceItems)
	if err != nil {
		return StepEvidenceResponse{}, err
	}
	for _, row := range cmds {
		cmdText, exitCode := parseCommandActivityDetail(row.DetailJSON, row.Summary)
		st := ""
		sub := ""
		if row.Status == string(domain.ActivityStatusRunning) {
			st = "run"
			sub = "running"
		} else if exitCode != nil {
			if *exitCode == 0 {
				st = "pass"
				sub = "exit 0"
			} else {
				st = "fail"
				sub = fmt.Sprintf("exit %d", *exitCode)
			}
		}
		ts := row.UpdatedAt
		if ts.IsZero() {
			ts = row.CreatedAt
		}
		resp.Items = append(resp.Items, StepEvidenceItem{
			Kind:      "command",
			Title:     cmdText,
			Subtitle:  sub,
			Status:    st,
			Timestamp: ts,
			Command:   cmdText,
			ExitCode:  exitCode,
		})
	}

	// 3. File changes from turn diffs in window.
	diffs, err := s.store.ListSessionTurnDiffsInWindow(ctx, ownerSession, since, until, maxStepEvidenceItems)
	if err != nil {
		return StepEvidenceResponse{}, err
	}
	for _, td := range diffs {
		var parsed domain.ConversationTurnDiff
		if json.Unmarshal([]byte(td.DiffJSON), &parsed) != nil {
			continue
		}
		ts := td.RequestedAt
		if td.CompletedAt != nil {
			ts = *td.CompletedAt
		}
		for _, f := range parsed.Files {
			resp.Items = append(resp.Items, StepEvidenceItem{
				Kind:      "file",
				Title:     f.Path,
				Subtitle:  fmt.Sprintf("+%d −%d", f.Additions, f.Deletions),
				Timestamp: ts,
				Path:      f.Path,
				Additions: f.Additions,
				Deletions: f.Deletions,
			})
		}
	}

	// 4. Commits from PR details (preferred commit dates) or workspace git log.
	seenCommits := map[string]bool{}
	commitBlobs, err := s.store.ListPRCommitsJSONForSession(ctx, ownerSession)
	if err != nil {
		return StepEvidenceResponse{}, err
	}
	type prCommit struct {
		SHA         string    `json:"sha"`
		Headline    string    `json:"headline"`
		CommittedAt time.Time `json:"committedAt"`
	}
	for _, blob := range commitBlobs {
		var list []prCommit
		if json.Unmarshal([]byte(blob), &list) != nil {
			continue
		}
		for _, c := range list {
			if c.CommittedAt.Before(since) || c.CommittedAt.After(until) || seenCommits[c.SHA] {
				continue
			}
			seenCommits[c.SHA] = true
			short := c.SHA
			if len(short) > 7 {
				short = short[:7]
			}
			resp.Items = append(resp.Items, StepEvidenceItem{
				Kind:      "commit",
				Title:     short + " " + c.Headline,
				Timestamp: c.CommittedAt.UTC(),
				CommitSHA: c.SHA,
			})
		}
	}
	if len(seenCommits) == 0 {
		if sess, ok, err := s.store.GetSession(ctx, ownerSession); err == nil && ok && strings.TrimSpace(sess.Metadata.WorkspacePath) != "" {
			if out, err := gitexec.Run(ctx, sess.Metadata.WorkspacePath, "log", "-n", "20", "--format=%H\x1f%h\x1f%s\x1f%aI"); err == nil {
				for _, line := range strings.Split(out, "\n") {
					parts := strings.Split(strings.TrimSpace(line), "\x1f")
					if len(parts) < 4 {
						continue
					}
					ts, err := time.Parse(time.RFC3339, parts[3])
					if err != nil || ts.Before(since) || ts.After(until) || seenCommits[parts[0]] {
						continue
					}
					seenCommits[parts[0]] = true
					resp.Items = append(resp.Items, StepEvidenceItem{
						Kind:      "commit",
						Title:     parts[1] + " " + parts[2],
						Timestamp: ts.UTC(),
						CommitSHA: parts[0],
					})
				}
			}
		}
	}

	// 5. Usage cost in window.
	usage, err := s.store.SumSessionUsageCostInWindow(ctx, ownerSession, since, until)
	if err != nil {
		return StepEvidenceResponse{}, err
	}
	resp.CostNanos = usage.CostNanos
	resp.InputTokens = usage.InputTokens
	resp.OutputTokens = usage.OutputTokens

	slices.SortStableFunc(resp.Items, func(a, b StepEvidenceItem) int {
		if a.Timestamp.After(b.Timestamp) {
			return -1
		}
		if a.Timestamp.Before(b.Timestamp) {
			return 1
		}
		return 0
	})
	if len(resp.Items) > maxStepEvidenceItems {
		resp.Items = resp.Items[:maxStepEvidenceItems]
	}

	return resp, nil
}

func normalizeProofText(s string) string {
	return strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), " ")
}

func parseCommandActivityDetail(detailJSON, summary string) (string, *int) {
	var m map[string]any
	cmdText := strings.TrimSpace(summary)
	var exitCode *int
	if json.Unmarshal([]byte(detailJSON), &m) == nil {
		if c, ok := m["command"].(string); ok && strings.TrimSpace(c) != "" {
			cmdText = strings.TrimSpace(c)
		}
		for _, k := range []string{"exitCode", "exit_code"} {
			if raw, exists := m[k]; exists && raw != nil {
				switch v := raw.(type) {
				case float64:
					ec := int(v)
					exitCode = &ec
				case int:
					ec := v
					exitCode = &ec
				}
				break
			}
		}
	}
	return cmdText, exitCode
}

func (s *Service) fetchStepEvidence(
	ctx context.Context,
	ownerSession domain.SessionID,
	since, now time.Time,
) ([]store.PlanvizCommandActivityRow, []store.PlanvizPRCheckRow, error) {
	cmds, err := s.store.ListSessionCommandActivitiesInWindow(ctx, ownerSession, since, now.Add(time.Second), 100)
	if err != nil {
		return nil, nil, err
	}
	prChecks, err := s.store.ListPRChecksForSessionHead(ctx, ownerSession)
	if err != nil {
		return nil, nil, err
	}
	return cmds, prChecks, nil
}

func (s *Service) ownerStepEvidence(
	ctx context.Context,
	plan domain.StructuredPlan,
	step domain.StructuredPlanStep,
	now time.Time,
) ([]store.PlanvizCommandActivityRow, []store.PlanvizPRCheckRow, error) {
	ownerSession := s.resolveStepOwnerSession(ctx, plan, step)
	if ownerSession == "" {
		return nil, nil, nil
	}
	since := plan.CreatedAt
	if step.StartedAt != nil {
		since = *step.StartedAt
	}
	return s.fetchStepEvidence(ctx, ownerSession, since, now)
}

func applyStepEvidenceMatches(
	plan *domain.StructuredPlan,
	stepIdx int,
	cmds []store.PlanvizCommandActivityRow,
	prChecks []store.PlanvizPRCheckRow,
	reportedValueForCheck map[string]string,
) []domain.StructuredPlanCheck {
	step := &plan.Steps[stepIdx]
	since := plan.CreatedAt
	if step.StartedAt != nil {
		since = *step.StartedAt
	}

	newlyFailed := []domain.StructuredPlanCheck{}

	for cIdx := range step.Checks {
		ck := &step.Checks[cIdx]
		prevState := ck.State
		val := ""
		if reportedValueForCheck != nil {
			val = strings.TrimSpace(reportedValueForCheck[ck.ID])
		}
		if ck.State == domain.PlanCheckAccepted {
			continue
		}

		switch ck.Kind {
		case domain.PlanCheckCommand:
			var latestRunTime time.Time
			if ck.Evidence != nil && ck.Evidence.EndedAt != nil && ck.Evidence.Source == "ao_plan_run" {
				latestRunTime = *ck.Evidence.EndedAt
			}
			wantProof := normalizeProofText(ck.Proof)
			matched := false
			for _, row := range cmds {
				if !latestRunTime.IsZero() && !row.CreatedAt.After(latestRunTime) {
					continue
				}
				cmdText, exitCode := parseCommandActivityDetail(row.DetailJSON, row.Summary)
				if wantProof == "" || !strings.Contains(normalizeProofText(cmdText), wantProof) {
					continue
				}
				matched = true
				started := row.CreatedAt
				ended := row.UpdatedAt
				if ended.IsZero() {
					ended = started
				}
				ev := &domain.StructuredPlanCheckEvidence{
					ActivityID:    row.ID,
					ExitCode:      exitCode,
					StartedAt:     &started,
					EndedAt:       &ended,
					OutputTail:    trimTail(row.CommandOutput, 8192),
					ReportedValue: val,
					Source:        "activity",
				}
				if ev.ReportedValue == "" && ck.Evidence != nil {
					ev.ReportedValue = ck.Evidence.ReportedValue
				}
				ck.Evidence = ev
				switch {
				case exitCode == nil:
					ck.State = domain.PlanCheckRan
					ck.Evidence.Note = "no exit code recorded; run through ao plan run or tick manually"
				case *exitCode == 0:
					ck.State = domain.PlanCheckChecked
				default:
					ck.State = domain.PlanCheckFailed
				}
				break
			}
			if !matched && ck.State == domain.PlanCheckPending && reportedValueForCheck != nil {
				if _, claimed := reportedValueForCheck[ck.ID]; claimed {
					if ck.Evidence == nil {
						ck.Evidence = &domain.StructuredPlanCheckEvidence{}
					}
					if val != "" {
						ck.Evidence.ReportedValue = val
					}
					ck.Evidence.Source = "claim_missing"
					ck.Evidence.Note = "claimed, no run found"
				}
			}

		case domain.PlanCheckCI:
			wantCheck := normalizeProofText(ck.Proof)
			var best *store.PlanvizPRCheckRow
			for i := range prChecks {
				prc := &prChecks[i]
				if prc.CreatedAt.Before(since) {
					continue
				}
				nameNorm := normalizeProofText(prc.Name)
				if wantCheck != "" && nameNorm != wantCheck && !strings.Contains(nameNorm, wantCheck) {
					continue
				}
				if best == nil || prc.CreatedAt.After(best.CreatedAt) {
					best = prc
				}
			}
			if best != nil {
				ts := best.CreatedAt
				ck.Evidence = &domain.StructuredPlanCheckEvidence{
					StartedAt: &ts,
					EndedAt:   &ts,
					CommitSHA: best.CommitHash,
					Source:    "ci",
					Note:      best.Status,
				}
				statusLower := strings.ToLower(strings.TrimSpace(best.Status))
				conclLower := strings.ToLower(strings.TrimSpace(best.Conclusion))
				switch {
				case statusLower == "passed" || statusLower == "success" || conclLower == "success":
					ck.State = domain.PlanCheckChecked
				case statusLower == "failed" || statusLower == "failure" || statusLower == "cancelled" || conclLower == "failure" || conclLower == "cancelled" || conclLower == "timed_out":
					ck.State = domain.PlanCheckFailed
				default:
					ck.State = domain.PlanCheckRan
				}
			}
		}

		if prevState != domain.PlanCheckFailed && ck.State == domain.PlanCheckFailed {
			newlyFailed = append(newlyFailed, *ck)
		}
	}

	return newlyFailed
}

// MatchStepChecks inspects evidence (command activities and PR CI checks) for one step
// and transitions check & step gate states atomically.
func (s *Service) MatchStepChecks(ctx context.Context, plan *domain.StructuredPlan, stepIdx int, reportedValueForCheck map[string]string) error {
	if s.store == nil || stepIdx < 0 || stepIdx >= len(plan.Steps) {
		return nil
	}
	now := s.now().UTC()
	stepID := plan.Steps[stepIdx].ID
	cmds, prChecks, err := s.ownerStepEvidence(ctx, *plan, plan.Steps[stepIdx], now)
	if err != nil {
		return err
	}

	var newlyFailed []domain.StructuredPlanCheck
	var updatedStep domain.StructuredPlanStep
	updated, err := s.mutatePlan(ctx, plan.ID, now, func(p *domain.StructuredPlan) error {
		idx := findStepIndex(p.Steps, stepID)
		if idx == -1 {
			return apierr.NotFound("PLAN_STEP_NOT_FOUND", fmt.Sprintf("Unknown step %q", stepID))
		}
		newlyFailed = applyStepEvidenceMatches(p, idx, cmds, prChecks, reportedValueForCheck)
		updatedStep = p.Steps[idx]
		return nil
	})
	if err != nil {
		return err
	}
	*plan = updated
	for _, failedCheck := range newlyFailed {
		s.notifyGateFailure(ctx, updated, updatedStep, failedCheck)
	}
	return nil
}

func (s *Service) notifyGateFailure(ctx context.Context, plan domain.StructuredPlan, step domain.StructuredPlanStep, ck domain.StructuredPlanCheck) {
	if s.onGateNotice == nil {
		return
	}
	exitNote := "failed"
	if ck.Evidence != nil && ck.Evidence.ExitCode != nil {
		exitNote = fmt.Sprintf("exit %d", *ck.Evidence.ExitCode)
	}
	msg := fmt.Sprintf("Check failed: %s, %s", ck.Text, exitNote)
	s.onGateNotice(ctx, plan, step, s.resolveStepOwnerSession(ctx, plan, step), msg)
}
