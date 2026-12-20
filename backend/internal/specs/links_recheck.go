// Fork addition (Specs): requirement verification propagation, shipped commits, recheck invalidation, and export.
package specs

import (
	"context"
	"fmt"
	"os"
	"strings"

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

// HandleIndexDiff inspects requirement changes between two index snapshots and
// flags edited checked requirements and dependent features for recheck.
func (s *Service) HandleIndexDiff(ctx context.Context, projectID domain.ProjectID, prev, next []SpecIndexEntry) {
	if s.store == nil || len(prev) == 0 {
		return
	}
	prevByFeature := make(map[string]SpecIndexEntry, len(prev))
	for _, e := range prev {
		prevByFeature[e.FeatureID] = e
	}
	nextByFeature := make(map[string]SpecIndexEntry, len(next))
	for _, e := range next {
		nextByFeature[e.FeatureID] = e
	}

	reqStates, _ := s.store.ListSpecRequirementStatesByProject(ctx, projectID)
	reqStateByKey := make(map[string]store.SpecRequirementState, len(reqStates))
	for _, rs := range reqStates {
		reqStateByKey[rs.FeatureID+" "+rs.RequirementID] = rs
	}

	now := s.now().UTC()
	changedFeatures := map[string]bool{}

	for fid, after := range nextByFeature {
		before, existed := prevByFeature[fid]
		if !existed {
			continue
		}
		prevReqText := make(map[string]string, len(before.Requirements))
		for _, r := range before.Requirements {
			prevReqText[r.ID] = strings.TrimSpace(r.Text)
		}
		featureReqsChanged := false
		for _, r := range after.Requirements {
			oldText, had := prevReqText[r.ID]
			if had && oldText != strings.TrimSpace(r.Text) {
				featureReqsChanged = true
				if st, ok := reqStateByKey[fid+" "+r.ID]; ok && st.State == "checked" {
					st.State = "recheck"
					st.RecheckReason = "requirement text changed"
					st.UpdatedAt = now
					_ = s.store.UpsertSpecRequirementState(ctx, st)
				}
			} else if !had {
				featureReqsChanged = true
			}
		}
		if featureReqsChanged {
			changedFeatures[fid] = true
		}
	}

	if len(changedFeatures) == 0 {
		return
	}

	// Any feature that `needs` a changed feature is flagged for recheck.
	for _, entry := range next {
		for _, dep := range entry.Needs {
			if changedFeatures[dep] {
				_ = s.store.UpsertSpecFeatureRecheck(ctx, projectID, entry.FeatureID, fmt.Sprintf("%s changed", dep), now)
				break
			}
		}
	}
}

// OnPlanUpdated propagates checked requirements from a structured plan to
// spec_requirement_state, and commits `status: shipped` on the plan's branch
// once every step in the plan has closed.
func (s *Service) OnPlanUpdated(ctx context.Context, plan domain.StructuredPlan) {
	if s.store == nil {
		return
	}
	now := s.now().UTC()

	// Group delivering steps per `F-n R-m` ref.
	stepsByRef := make(map[string][]domain.StructuredPlanStep)
	for _, st := range plan.Steps {
		for _, ref := range st.Requirements {
			stepsByRef[ref] = append(stepsByRef[ref], st)
		}
	}

	worktreeDir, _ := s.resolvePlanWorktreeDir(ctx, plan)
	headCommit := ""
	if worktreeDir != "" {
		headCommit, _ = gitexec.HeadShortSHA(ctx, worktreeDir)
	}

	for ref, steps := range stepsByRef {
		allClosed := len(steps) > 0
		var lastStep domain.StructuredPlanStep
		for _, st := range steps {
			if st.State != domain.StructuredStepChecked && st.State != domain.StructuredStepAccepted {
				allClosed = false
				break
			}
			lastStep = st
		}
		if !allClosed {
			continue
		}
		fid, rid, ok := domain.ParseRequirementRef(ref)
		if !ok {
			continue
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

	// When the last step closes, commit `status: shipped` on the plan's branch.
	if plan.State == domain.StructuredPlanFinished && worktreeDir != "" {
		filesToShip := map[string]string{}
		shippedIDs := []string{}
		for _, feat := range plan.Features {
			if feat.Relation != domain.PlanFeatureAdds {
				continue
			}
			relPath := feat.Path
			if relPath == "" {
				if idx, ok, err := s.getIndexByFeature(ctx, plan.ProjectID, feat.FeatureID); err == nil && ok {
					relPath = idx.RelPath
				}
			}
			if relPath == "" {
				continue
			}
			absPath, err := resolveContainedPath(worktreeDir, relPath)
			if err != nil {
				continue
			}
			raw, err := os.ReadFile(absPath)
			if err != nil {
				continue
			}
			doc, err := Parse(string(raw))
			if err != nil || doc.Status == StatusShipped {
				continue
			}
			doc.Status = StatusShipped
			filesToShip[relPath] = Format(doc)
			shippedIDs = append(shippedIDs, feat.FeatureID)
		}
		if len(filesToShip) > 0 {
			msg := fmt.Sprintf("spec: %s shipped — %s", strings.Join(shippedIDs, ", "), plan.Title)
			if _, err := CommitSpecFilesInDir(ctx, worktreeDir, filesToShip, msg); err == nil {
				s.emitProposerNotice(ctx, plan.ProjectID, plan.ProposedBy, plan.ID, fmt.Sprintf("Committed status: shipped for %s on the plan branch; push if a PR is already open.", strings.Join(shippedIDs, ", ")))
			}
		}
	}

	s.publish(string(plan.ProjectID))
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
		states, err := s.store.ListSpecRequirementStatesByProject(ctx, pid)
		if err != nil {
			return err
		}
		for _, st := range states {
			if st.FeatureID == fid && st.RequirementID == rid && st.State == "recheck" {
				st.State = "checked"
				st.RecheckReason = ""
				st.UpdatedAt = s.now().UTC()
				if err := s.store.UpsertSpecRequirementState(ctx, st); err != nil {
					return err
				}
			}
		}
	} else {
		if err := s.store.DeleteSpecFeatureRecheck(ctx, pid, fid); err != nil {
			return err
		}
		states, err := s.store.ListSpecRequirementStatesByProject(ctx, pid)
		if err == nil {
			for _, st := range states {
				if st.FeatureID == fid && st.State == "recheck" {
					st.State = "checked"
					st.RecheckReason = ""
					st.UpdatedAt = s.now().UTC()
					_ = s.store.UpsertSpecRequirementState(ctx, st)
				}
			}
		}
	}
	s.publish(projectID)
	return nil
}

// ExportMarkdown implements the ExportMarkdown operation.
func (s *Service) ExportMarkdown(ctx context.Context, projectID string) (SpecExportResult, error) {
	tree, err := s.GetTree(ctx, projectID)
	if err != nil {
		return SpecExportResult{}, err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "# Project Specs (%s)\n\n", projectID)
	if tree.Branch != "" {
		fmt.Fprintf(&b, "Branch: `%s` (%s)\n\n", tree.Branch, tree.HeadShortSHA)
	}
	b.WriteString("## Features\n\n")
	for _, f := range tree.Features {
		fmt.Fprintf(&b, "### %s: %s (`%s`)\n\n", f.FeatureID, f.Title, f.Status)
		fmt.Fprintf(&b, "- File: `%s`\n", f.Path)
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
