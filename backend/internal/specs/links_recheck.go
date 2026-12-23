// Fork addition (Specs): which requirements a plan has proven, rechecks, and export.
package specs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// LinkedPlanSummary defines the LinkedPlanSummary type.
type LinkedPlanSummary struct {
	PlanID   string `json:"planId"`
	Title    string `json:"title"`
	Relation string `json:"relation"`
	State    string `json:"state"`
	Done     int    `json:"done"`
	Total    int    `json:"total"`
}

// DismissRecheckInput defines the DismissRecheckInput type.
type DismissRecheckInput struct {
	FeatureID     string `json:"featureId"`
	RequirementID string `json:"requirementId,omitempty"`
}

// SpecExportResult defines the SpecExportResult type.
type SpecExportResult struct {
	ProjectID string `json:"projectId"`
	Filename  string `json:"filename"`
	Markdown  string `json:"markdown"`
}

func (s *Service) requirementStatesByKey(ctx context.Context, projectID domain.ProjectID) map[string]store.SpecRequirementState {
	states, _ := s.store.ListSpecRequirementStatesByProject(ctx, projectID)
	byKey := make(map[string]store.SpecRequirementState, len(states))
	for _, rs := range states {
		byKey[rs.FeatureID+" "+rs.RequirementID] = rs
	}
	return byKey
}

// OnPlanUpdated propagates checked requirements from a structured plan to
// spec_requirement_state, and marks the features it added as shipped once every
// step in the plan has closed.
func (s *Service) OnPlanUpdated(ctx context.Context, plan domain.StructuredPlan) {
	if s.store == nil {
		return
	}
	now := s.now().UTC()

	// Group delivering steps per `F-n R-m` ref from both step requirements and check requirements.
	stepsByRef := make(map[string][]domain.StructuredPlanStep)
	for _, st := range plan.Steps {
		seenRefs := make(map[string]struct{}, len(st.Requirements)+len(st.Checks))
		addRef := func(ref string) {
			ref = strings.TrimSpace(ref)
			if ref == "" {
				return
			}
			if _, dup := seenRefs[ref]; !dup {
				seenRefs[ref] = struct{}{}
				stepsByRef[ref] = append(stepsByRef[ref], st)
			}
		}
		for _, ref := range st.Requirements {
			addRef(ref)
		}
		for _, ck := range st.Checks {
			addRef(ck.Requirement)
		}
	}

	var existingByKey map[string]store.SpecRequirementState
	worktreeDir := s.planWorktreeDir(ctx, plan)
	headCommit := ""
	if worktreeDir != "" {
		headCommit, _ = gitexec.HeadShortSHA(ctx, worktreeDir)
	}

	for ref, steps := range stepsByRef {
		allClosed := len(steps) > 0
		var lastStep domain.StructuredPlanStep
		var latestCheckedAt time.Time
		for _, st := range steps {
			if st.State != domain.StructuredStepChecked && st.State != domain.StructuredStepAccepted {
				allClosed = false
				break
			}
			if st.CheckedAt != nil && st.CheckedAt.After(latestCheckedAt) {
				latestCheckedAt = *st.CheckedAt
				lastStep = st
			} else if lastStep.ID == "" {
				lastStep = st
			}
		}
		if !allClosed {
			continue
		}
		fid, rid, ok := domain.ParseRequirementRef(ref)
		if !ok {
			continue
		}
		if latestCheckedAt.IsZero() {
			latestCheckedAt = plan.UpdatedAt
		}
		if existingByKey == nil {
			existingByKey = s.requirementStatesByKey(ctx, plan.ProjectID)
		}
		if cur, exists := existingByKey[fid+" "+rid]; exists && cur.State == "recheck" && !latestCheckedAt.IsZero() {
			sameProof := cur.ProofPlanID == plan.ID && cur.ProofStepID == lastStep.ID
			if cur.UpdatedAt.After(latestCheckedAt) || (cur.UpdatedAt.Equal(latestCheckedAt) && sameProof) {
				continue
			}
		}
		checkID := ""
		commitSHA := headCommit
		for _, ck := range lastStep.Checks {
			if ck.Requirement == ref || checkID == "" {
				checkID = ck.ID
			}
			if ck.Evidence != nil && ck.Evidence.CommitSHA != "" {
				commitSHA = ck.Evidence.CommitSHA
			}
		}
		_ = s.store.UpsertSpecRequirementState(ctx, store.SpecRequirementState{
			ProjectID:     plan.ProjectID,
			FeatureID:     fid,
			RequirementID: rid,
			State:         "checked",
			ProofPlanID:   plan.ID,
			ProofStepID:   lastStep.ID,
			ProofCheckID:  checkID,
			ProofCommit:   commitSHA,
			RecheckReason: "",
			UpdatedAt:     now,
		})
	}

	if plan.State == domain.StructuredPlanFinished {
		if err := s.shipFeatures(ctx, plan); err != nil {
			slog.WarnContext(ctx, "could not mark the features of a finished plan as shipped", "plan", plan.ID, "error", err)
		}
	}

	s.publish(string(plan.ProjectID))
}

func (s *Service) shipFeatures(ctx context.Context, plan domain.StructuredPlan) error {
	return s.write(ctx, string(plan.ProjectID), func(w *specWrite) error {
		for _, feat := range plan.Features {
			spec, ok := findSpec(w.specs, feat.FeatureID)
			if feat.Relation != domain.PlanFeatureAdds || !ok || spec.doc.Status == StatusShipped {
				continue
			}
			if _, err := w.edit(feat.FeatureID, withStatus(spec.Content, spec.doc, StatusShipped), "shipped with "+plan.Title, plan.ProposedBy); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Service) planWorktreeDir(ctx context.Context, plan domain.StructuredPlan) string {
	sessions := []domain.SessionID{plan.SessionID}
	if plan.CrewJobID != "" {
		if job, ok, err := s.store.GetCrewJob(ctx, plan.CrewJobID); err == nil && ok {
			for _, seat := range job.Seats {
				sessions = append(sessions, seat.SessionID)
			}
		}
	}
	for _, id := range sessions {
		if id == "" {
			continue
		}
		if sess, ok, err := s.store.GetSession(ctx, id); err == nil && ok {
			if dir := strings.TrimSpace(sess.Metadata.WorkspacePath); dir != "" {
				return dir
			}
		}
	}
	proj, err := s.requireProject(ctx, string(plan.ProjectID))
	if err != nil {
		return ""
	}
	return proj.Path
}

// DismissRecheck implements the DismissRecheck operation.
func (s *Service) DismissRecheck(ctx context.Context, projectID string, input DismissRecheckInput, secret string) error {
	if !s.VerifyApprovalSecret(secret) {
		return apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can dismiss a spec recheck", nil)
	}
	fid := strings.TrimSpace(input.FeatureID)
	if fid == "" {
		return apierr.Invalid("SPEC_FEATURE_REQUIRED", "featureId is required", nil)
	}
	pid := domain.ProjectID(projectID)
	rid := strings.TrimSpace(input.RequirementID)
	if rid != "" {
		if err := s.clearRequirementRechecks(ctx, pid, fid, rid); err != nil {
			return err
		}
	} else {
		if err := s.store.DeleteSpecFeatureRecheck(ctx, pid, fid); err != nil {
			return err
		}
		_ = s.clearRequirementRechecks(ctx, pid, fid, "")
	}
	s.publish(projectID)
	return nil
}

// clearRequirementRechecks ends the rechecks on fid; an empty rid means every requirement. Only a proven one is checked again.
func (s *Service) clearRequirementRechecks(ctx context.Context, pid domain.ProjectID, fid, rid string) error {
	states, err := s.store.ListSpecRequirementStatesByProject(ctx, pid)
	if err != nil {
		return err
	}
	var errs []error
	for _, st := range states {
		if st.FeatureID != fid || (rid != "" && st.RequirementID != rid) || st.State != "recheck" {
			continue
		}
		st.State = "unchecked"
		if st.ProofStepID != "" || st.ProofPlanID != "" {
			st.State = "checked"
		}
		st.RecheckReason = ""
		st.UpdatedAt = s.now().UTC()
		errs = append(errs, s.store.UpsertSpecRequirementState(ctx, st))
	}
	return errors.Join(errs...)
}

// ExportMarkdown implements the ExportMarkdown operation.
func (s *Service) ExportMarkdown(ctx context.Context, projectID string) (SpecExportResult, error) {
	tree, err := s.GetTree(ctx, projectID)
	if err != nil {
		return SpecExportResult{}, err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# Project Specs (%s)\n\n", projectID)
	b.WriteString("## Features\n\n")
	for _, f := range tree.Features {
		fmt.Fprintf(&b, "### %s: %s (`%s`)\n\n", f.FeatureID, f.Title, f.Status)
		fmt.Fprintf(&b, "- Version: %d\n", f.Version)
		if f.PartOf != "" {
			fmt.Fprintf(&b, "- Part of: %s\n", f.PartOf)
		}
		if len(f.Needs) > 0 {
			fmt.Fprintf(&b, "- Needs: %s\n", strings.Join(f.Needs, ", "))
		}
		if len(f.Replaces) > 0 {
			fmt.Fprintf(&b, "- Replaces: %s\n", strings.Join(f.Replaces, ", "))
		}
		if f.RecheckReason != "" {
			fmt.Fprintf(&b, "- Recheck: %s\n", f.RecheckReason)
		}
		if len(f.Requirements) > 0 {
			b.WriteString("\nRequirements:\n")
			stateByReq := make(map[string]store.SpecRequirementState, len(f.RequirementStates))
			for _, rs := range f.RequirementStates {
				stateByReq[rs.RequirementID] = rs
			}
			for _, r := range f.Requirements {
				rs := stateByReq[r.ID]
				box := "[ ]"
				suffix := ""
				switch rs.State {
				case "checked":
					box = "[x]"
					if rs.ProofCommit != "" {
						suffix = fmt.Sprintf(" _(step %s · %s)_", rs.ProofStepID, rs.ProofCommit)
					}
				case "recheck":
					box = "[!]"
					suffix = " _(recheck)_"
				}
				fmt.Fprintf(&b, "- %s **%s** %s%s\n", box, r.ID, r.Text, suffix)
			}
		}
		b.WriteString("\n")
	}

	// Include Crew decisions and changes.
	pid := domain.ProjectID(projectID)
	if decisions, err := s.store.ListCrewRecords(ctx, pid, domain.CrewRecordDecision, ""); err == nil && len(decisions) > 0 {
		b.WriteString("## Decisions\n\n")
		for _, d := range decisions {
			fmt.Fprintf(&b, "- **D-%d** %s (`%s`)\n", d.Number, d.Title, d.Status)
		}
		b.WriteString("\n")
	}
	if changes, err := s.store.ListCrewRecords(ctx, pid, domain.CrewRecordChange, ""); err == nil && len(changes) > 0 {
		b.WriteString("## Changes\n\n")
		for _, c := range changes {
			fmt.Fprintf(&b, "- **C-%d** %s (`%s`)\n", c.Number, c.Title, c.Status)
		}
		b.WriteString("\n")
	}

	return SpecExportResult{
		ProjectID: projectID,
		Filename:  projectID + "-specs.md",
		Markdown:  b.String(),
	}, nil
}
