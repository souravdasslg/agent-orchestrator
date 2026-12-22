// Fork addition (Specs): agent spec proposals, stale checks, diffs, and plan-branch commits.
package specs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// ProposeSpecInput defines the ProposeSpecInput type.
type ProposeSpecInput struct {
	FeatureID string `json:"featureId"`
	Area      string `json:"area,omitempty"`
	Slug      string `json:"slug,omitempty"`
	Path      string `json:"path,omitempty"`
	Content   string `json:"content"`
	Summary   string `json:"summary,omitempty"`
	Reason    string `json:"reason,omitempty"`
	PlanID    string `json:"planId,omitempty"`
}

// ProposalDecisionInput defines the ProposalDecisionInput type.
type ProposalDecisionInput struct {
	Note    string `json:"note,omitempty"`
	Message string `json:"message,omitempty"`
}

// SpecProposalView defines the SpecProposalView type.
type SpecProposalView struct {
	store.SpecProposal
	Stale       bool   `json:"stale"`
	CurrentHash string `json:"currentHash,omitempty"`
	TargetDir   string `json:"targetDir,omitempty"`
	Patch       string `json:"patch,omitempty"`
}

// ProposerNotifier defines the ProposerNotifier type.
type ProposerNotifier func(ctx context.Context, projectID domain.ProjectID, proposedBy, planID, message string)

// SetProposerNotifier implements the SetProposerNotifier operation.
func (s *Service) SetProposerNotifier(fn ProposerNotifier) {
	s.mu.Lock()
	s.notifyProposer = fn
	s.mu.Unlock()
}

func randomProposalID() string {
	var raw [8]byte
	_, _ = rand.Read(raw[:])
	return "sprop-" + hex.EncodeToString(raw[:])
}

// ProposeSpec implements the ProposeSpec operation.
func (s *Service) ProposeSpec(ctx context.Context, sessionID domain.SessionID, input ProposeSpecInput) (SpecProposalView, error) {
	if s.store == nil {
		return SpecProposalView{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Spec store is unavailable", nil)
	}
	sess, found, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if !found {
		return SpecProposalView{}, apierr.NotFound("SESSION_NOT_FOUND", fmt.Sprintf("Unknown session %q", sessionID))
	}

	root, err := s.resolveProjectRoot(ctx, string(sess.ProjectID))
	if err != nil {
		return SpecProposalView{}, err
	}
	_, _ = s.ReindexProject(ctx, string(sess.ProjectID))

	planID := strings.TrimSpace(input.PlanID)
	targetDir := root
	if planID != "" {
		plan, ok, err := s.store.GetStructuredPlan(ctx, planID)
		if err != nil {
			return SpecProposalView{}, err
		}
		if !ok {
			return SpecProposalView{}, apierr.NotFound("PLAN_NOT_FOUND", fmt.Sprintf("Unknown plan %q", planID))
		}
		if plan.ProjectID != sess.ProjectID {
			return SpecProposalView{}, apierr.New(apierr.KindForbidden, "SPEC_PLAN_PROJECT_MISMATCH", "Plan does not belong to this session's project", nil)
		}
		if dir, dirErr := s.resolvePlanWorktreeDir(ctx, plan); dirErr == nil && dir != "" {
			targetDir = dir
		}
	}

	rawContent := input.Content
	if !strings.HasSuffix(rawContent, "\n") {
		rawContent += "\n"
	}
	doc, parseErr := Parse(rawContent)
	if parseErr != nil {
		return SpecProposalView{}, parseErrToAPI(parseErr)
	}

	fid := strings.TrimSpace(input.FeatureID)
	var kind string
	relPath := strings.TrimSpace(input.Path)
	baseHash := ""

	if fid == "" || strings.EqualFold(fid, "new") {
		fid = doc.ID
	} else if fid != doc.ID {
		return SpecProposalView{}, apierr.Invalid("SPEC_ID_MISMATCH", fmt.Sprintf("proposal featureId %q does not match frontmatter id %q", fid, doc.ID), nil)
	}

	existingEntry, exists, err := s.getIndexByFeature(ctx, sess.ProjectID, fid)
	if err != nil {
		return SpecProposalView{}, err
	}
	if exists {
		kind = "edit"
		relPath = existingEntry.RelPath
		baseHash = existingEntry.FileHash
	} else {
		kind = "new"
		ids, err := s.store.GetSpecIDs(ctx, sess.ProjectID)
		if err != nil {
			return SpecProposalView{}, err
		}
		if err := requireUnusedFeatureID(fid, ids.HighestFeatureNum); err != nil {
			return SpecProposalView{}, err
		}
		if relPath == "" {
			relPath = defaultFeaturePath(input.Area, input.Slug, doc.Title)
		}
		if _, _, pathErr := ValidateFeaturePath(relPath); pathErr != nil {
			return SpecProposalView{}, apierr.Invalid(string(pathErr.Code), pathErr.Message, nil)
		}
		absPath, err := resolveContainedPath(targetDir, relPath)
		if err != nil {
			return SpecProposalView{}, err
		}
		if err := requireSpecFileAbsent(absPath, relPath); err != nil {
			return SpecProposalView{}, err
		}
		if targetDir != root {
			rootAbsPath, err := resolveContainedPath(root, relPath)
			if err != nil {
				return SpecProposalView{}, err
			}
			if err := requireSpecFileAbsent(rootAbsPath, relPath); err != nil {
				return SpecProposalView{}, err
			}
		}
	}

	proposedBy := string(sessionID)
	if memberID, _, ok, err := s.store.CrewSeatDetails(ctx, sessionID); err == nil && ok && memberID != "" {
		proposedBy = memberID
	}

	now := s.now().UTC()
	prop := store.SpecProposal{
		ID:         randomProposalID(),
		ProjectID:  sess.ProjectID,
		FeatureID:  fid,
		RelPath:    relPath,
		Kind:       kind,
		BaseHash:   baseHash,
		NewText:    rawContent,
		Summary:    strings.TrimSpace(input.Summary),
		Reason:     strings.TrimSpace(input.Reason),
		ProposedBy: proposedBy,
		PlanID:     planID,
		State:      "pending",
		CreatedAt:  now,
		UpdatedAt:  now,
	}
	if err := s.store.InsertSpecProposal(ctx, prop); err != nil {
		return SpecProposalView{}, err
	}
	s.publish(string(sess.ProjectID))
	return s.hydrateProposalView(ctx, root, prop), nil
}

// SyncPlanProposals implements the SyncPlanProposals operation.
func (s *Service) SyncPlanProposals(ctx context.Context, plan domain.StructuredPlan) error {
	if s.store == nil {
		return nil
	}
	root, err := s.resolveProjectRoot(ctx, string(plan.ProjectID))
	if err != nil {
		return err
	}
	now := s.now().UTC()
	if err := s.store.SupersedePendingPlanProposals(ctx, plan.ID, now); err != nil {
		return err
	}
	for _, feat := range plan.Features {
		if strings.TrimSpace(feat.Draft) == "" {
			continue
		}
		doc, err := Parse(feat.Draft)
		if err != nil {
			continue
		}
		kind := "edit"
		if feat.Relation == domain.PlanFeatureAdds {
			kind = "new"
		}
		relPath := strings.TrimSpace(feat.Path)
		baseHash := ""
		if existing, ok, err := s.getIndexByFeature(ctx, plan.ProjectID, feat.FeatureID); err == nil && ok {
			relPath = existing.RelPath
			baseHash = existing.FileHash
		}
		if relPath == "" {
			relPath = defaultFeaturePath(feat.Area, feat.Slug, doc.Title)
		}
		if baseHash == "" && kind == "edit" {
			if raw, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(relPath))); err == nil {
				baseHash = sha256Hex(raw)
			}
		}
		content := feat.Draft
		if !strings.HasSuffix(content, "\n") {
			content += "\n"
		}
		prop := store.SpecProposal{
			ID:         randomProposalID(),
			ProjectID:  plan.ProjectID,
			FeatureID:  feat.FeatureID,
			RelPath:    relPath,
			Kind:       kind,
			BaseHash:   baseHash,
			NewText:    content,
			Summary:    plan.Title,
			Reason:     plan.Why,
			ProposedBy: plan.ProposedBy,
			PlanID:     plan.ID,
			State:      "pending",
			CreatedAt:  now,
			UpdatedAt:  now,
		}
		if err := s.store.InsertSpecProposal(ctx, prop); err != nil {
			return err
		}
	}
	s.publish(string(plan.ProjectID))
	return nil
}

// ListProposals implements the ListProposals operation.
func (s *Service) ListProposals(ctx context.Context, projectID, stateFilter string) ([]SpecProposalView, error) {
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return nil, err
	}
	rows, err := s.store.ListSpecProposalsByProject(ctx, domain.ProjectID(projectID), strings.TrimSpace(stateFilter))
	if err != nil {
		return nil, err
	}
	out := make([]SpecProposalView, 0, len(rows))
	for _, r := range rows {
		out = append(out, s.hydrateProposalView(ctx, root, r))
	}
	return out, nil
}

// AcceptPlanProposals implements the AcceptPlanProposals operation.
func (s *Service) AcceptPlanProposals(ctx context.Context, plan domain.StructuredPlan) (string, error) {
	if s.store == nil {
		return "", nil
	}
	props, err := s.store.ListSpecProposalsByPlan(ctx, plan.ID)
	if err != nil {
		return "", err
	}
	pending := make([]store.SpecProposal, 0, len(props))
	for _, p := range props {
		if p.State == "pending" {
			pending = append(pending, p)
		}
	}
	if len(pending) == 0 {
		return "", nil
	}

	targetDir, err := s.resolvePlanWorktreeDir(ctx, plan)
	if err != nil {
		return "", err
	}

	unlock := s.lockWorktree(targetDir)
	defer unlock()

	ids, err := s.store.GetSpecIDs(ctx, plan.ProjectID)
	if err != nil {
		return "", err
	}

	files := make(map[string]string, len(pending))
	seenPaths := make(map[string]string, len(pending))
	parts := make([]string, 0, len(pending))
	for _, p := range pending {
		if prevFID, dup := seenPaths[p.RelPath]; dup {
			return "", apierr.New(apierr.KindConflict, "SPEC_PATH_CONFLICT", fmt.Sprintf("Multiple proposals target %q (%s, %s)", p.RelPath, prevFID, p.FeatureID), nil)
		}
		seenPaths[p.RelPath] = p.FeatureID

		absPath, err := resolveContainedPath(targetDir, p.RelPath)
		if err != nil {
			return "", err
		}
		if err := s.checkProposalApplies(ctx, p, absPath, ids.HighestFeatureNum, staleProposalText{
			deletedNotice: fmt.Sprintf("Spec proposal %s for %s is stale because the file was deleted; please rebase it.", p.ID, p.FeatureID),
			deletedError:  fmt.Sprintf("Spec %s was deleted since proposal %s was created", p.FeatureID, p.ID),
			changedNotice: fmt.Sprintf("Spec proposal %s for %s is stale because the file changed; please rebase it.", p.ID, p.FeatureID),
			changedError:  fmt.Sprintf("Spec %s changed since proposal %s was created", p.FeatureID, p.ID),
		}); err != nil {
			return "", err
		}
		text := p.NewText
		if p.Kind == "new" {
			if doc, err := Parse(text); err == nil {
				doc.Status = StatusBuilding
				text = Format(doc)
			}
		}
		files[p.RelPath] = text
		commits, _ := gitexec.LogFile(ctx, targetDir, p.RelPath, 200)
		parts = append(parts, fmt.Sprintf("%s v%d", p.FeatureID, len(commits)+1))
	}

	commitMsg := fmt.Sprintf("spec: %s — %s", strings.Join(parts, ", "), plan.Title)
	sha, err := CommitSpecFilesInDir(ctx, targetDir, files, commitMsg)
	if err != nil {
		return "", err
	}

	now := s.now().UTC()
	for _, p := range pending {
		if err := s.store.UpdateSpecProposalState(ctx, p.ID, "accepted", "approved with plan", sha, now); err != nil {
			return sha, err
		}
	}
	_, _ = s.ReindexProject(ctx, string(plan.ProjectID))
	s.publish(string(plan.ProjectID))
	return sha, nil
}

type staleProposalText struct {
	deletedNotice string
	deletedError  string
	changedNotice string
	changedError  string
}

func (s *Service) checkProposalApplies(ctx context.Context, prop store.SpecProposal, absPath string, highestFeature int, text staleProposalText) error {
	if prop.Kind == "new" {
		if err := requireUnusedFeatureID(prop.FeatureID, highestFeature); err != nil {
			return err
		}
		return requireSpecFileAbsent(absPath, prop.RelPath)
	}
	if prop.Kind != "edit" || prop.BaseHash == "" {
		return nil
	}
	cur, readErr := os.ReadFile(absPath)
	if readErr != nil && !os.IsNotExist(readErr) {
		return readErr
	}
	notice, message := text.changedNotice, text.changedError
	if readErr != nil {
		notice, message = text.deletedNotice, text.deletedError
	} else if sha256Hex(cur) == prop.BaseHash {
		return nil
	}
	s.emitProposerNotice(ctx, prop.ProjectID, prop.ProposedBy, prop.PlanID, notice)
	return apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_STALE", message, nil)
}

// AcceptProposal implements the AcceptProposal operation.
func (s *Service) AcceptProposal(ctx context.Context, projectID, proposalID, secret string) (SpecProposalView, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecProposalView{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can accept a spec proposal", nil)
	}
	prop, ok, err := s.store.GetSpecProposal(ctx, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if !ok || string(prop.ProjectID) != projectID {
		return SpecProposalView{}, apierr.NotFound("SPEC_PROPOSAL_NOT_FOUND", fmt.Sprintf("Unknown spec proposal %q", proposalID))
	}
	if prop.State != "pending" {
		return SpecProposalView{}, apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_NOT_PENDING", fmt.Sprintf("Proposal %s is already %s", prop.ID, prop.State), nil)
	}

	targetDir, err := s.resolveProposalTargetDir(ctx, prop)
	if err != nil {
		return SpecProposalView{}, err
	}
	absPath, err := resolveContainedPath(targetDir, prop.RelPath)
	if err != nil {
		return SpecProposalView{}, err
	}
	unlock := s.lockWorktree(targetDir)
	defer unlock()

	// Re-read proposal under lock to prevent concurrent double-accept.
	prop, ok, err = s.store.GetSpecProposal(ctx, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if !ok || prop.State != "pending" {
		return SpecProposalView{}, apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_NOT_PENDING", fmt.Sprintf("Proposal %s is already %s", proposalID, prop.State), nil)
	}
	highestFeature := 0
	if prop.Kind == "new" {
		ids, err := s.store.GetSpecIDs(ctx, prop.ProjectID)
		if err != nil {
			return SpecProposalView{}, err
		}
		highestFeature = ids.HighestFeatureNum
	}
	if err := s.checkProposalApplies(ctx, prop, absPath, highestFeature, staleProposalText{
		deletedNotice: fmt.Sprintf("Spec proposal %s for %s is stale because the file was deleted; please rebase against the latest spec.", prop.ID, prop.FeatureID),
		deletedError:  "Spec file was deleted since proposal was created; rebase required",
		changedNotice: fmt.Sprintf("Spec proposal %s for %s is stale; please rebase against the latest spec.", prop.ID, prop.FeatureID),
		changedError:  "Spec file changed since proposal was created; rebase required",
	}); err != nil {
		return SpecProposalView{}, err
	}

	commits, _ := gitexec.LogFile(ctx, targetDir, prop.RelPath, 200)
	nextVer := len(commits) + 1
	summary := prop.Summary
	if summary == "" {
		summary = "update " + prop.FeatureID
	}
	commitMsg := fmt.Sprintf("spec: %s v%d, %s", prop.FeatureID, nextVer, summary)
	sha, err := CommitSpecFilesInDir(ctx, targetDir, map[string]string{prop.RelPath: prop.NewText}, commitMsg)
	if err != nil {
		return SpecProposalView{}, err
	}

	now := s.now().UTC()
	if err := s.store.UpdateSpecProposalState(ctx, prop.ID, "accepted", "", sha, now); err != nil {
		return SpecProposalView{}, err
	}
	_, _ = s.ReindexProject(ctx, projectID)
	s.publish(projectID)

	updated, _, _ := s.store.GetSpecProposal(ctx, prop.ID)
	root, _ := s.resolveProjectRoot(ctx, projectID)
	return s.hydrateProposalView(ctx, root, updated), nil
}

// RejectProposal implements the RejectProposal operation.
func (s *Service) RejectProposal(ctx context.Context, projectID, proposalID, note, secret string) (SpecProposalView, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecProposalView{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can reject a spec proposal", nil)
	}
	prop, ok, err := s.store.GetSpecProposal(ctx, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if !ok || string(prop.ProjectID) != projectID {
		return SpecProposalView{}, apierr.NotFound("SPEC_PROPOSAL_NOT_FOUND", fmt.Sprintf("Unknown spec proposal %q", proposalID))
	}
	if prop.State != "pending" {
		return SpecProposalView{}, apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_NOT_PENDING", fmt.Sprintf("Proposal %s is already %s", prop.ID, prop.State), nil)
	}
	now := s.now().UTC()
	if err := s.store.UpdateSpecProposalState(ctx, prop.ID, "rejected", strings.TrimSpace(note), "", now); err != nil {
		return SpecProposalView{}, err
	}
	msg := fmt.Sprintf("Spec proposal %s for %s was rejected.", prop.ID, prop.FeatureID)
	if strings.TrimSpace(note) != "" {
		msg += " " + strings.TrimSpace(note)
	}
	s.emitProposerNotice(ctx, prop.ProjectID, prop.ProposedBy, prop.PlanID, msg)
	s.publish(projectID)

	updated, _, _ := s.store.GetSpecProposal(ctx, prop.ID)
	root, _ := s.resolveProjectRoot(ctx, projectID)
	return s.hydrateProposalView(ctx, root, updated), nil
}

// ReplyProposal implements the ReplyProposal operation.
func (s *Service) ReplyProposal(ctx context.Context, projectID, proposalID, message, secret string) (SpecProposalView, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecProposalView{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can reply to a spec proposal", nil)
	}
	prop, ok, err := s.store.GetSpecProposal(ctx, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if !ok || string(prop.ProjectID) != projectID {
		return SpecProposalView{}, apierr.NotFound("SPEC_PROPOSAL_NOT_FOUND", fmt.Sprintf("Unknown spec proposal %q", proposalID))
	}
	if strings.TrimSpace(message) == "" {
		return SpecProposalView{}, apierr.Invalid("SPEC_REPLY_EMPTY", "message is required", nil)
	}
	if !s.emitProposerNotice(ctx, prop.ProjectID, prop.ProposedBy, prop.PlanID, fmt.Sprintf("Reply on spec proposal %s (%s): %s", prop.ID, prop.FeatureID, strings.TrimSpace(message))) {
		return SpecProposalView{}, apierr.Unavailable("SPEC_NOTIFIER_UNAVAILABLE", "Spec proposer notifier is not configured")
	}
	root, _ := s.resolveProjectRoot(ctx, projectID)
	return s.hydrateProposalView(ctx, root, prop), nil
}

// emitProposerNotice reports whether a notifier is configured.
func (s *Service) emitProposerNotice(ctx context.Context, projectID domain.ProjectID, proposedBy, planID, message string) bool {
	s.mu.Lock()
	fn := s.notifyProposer
	s.mu.Unlock()
	if fn == nil {
		return false
	}
	fn(ctx, projectID, proposedBy, planID, message)
	return true
}

func (s *Service) resolveProposalTargetDir(ctx context.Context, prop store.SpecProposal) (string, error) {
	if prop.PlanID != "" {
		if plan, ok, err := s.store.GetStructuredPlan(ctx, prop.PlanID); err == nil && ok {
			if plan.ProjectID != prop.ProjectID {
				return "", apierr.New(apierr.KindForbidden, "SPEC_PLAN_PROJECT_MISMATCH", "Plan does not belong to this proposal's project", nil)
			}
			if dir, err := s.resolvePlanWorktreeDir(ctx, plan); err == nil && dir != "" {
				return dir, nil
			}
		}
	}
	return s.resolveProjectRoot(ctx, string(prop.ProjectID))
}

func (s *Service) resolvePlanWorktreeDir(ctx context.Context, plan domain.StructuredPlan) (string, error) {
	if plan.SessionID != "" {
		if sess, ok, err := s.store.GetSession(ctx, plan.SessionID); err == nil && ok {
			if p := strings.TrimSpace(sess.Metadata.WorkspacePath); p != "" {
				return p, nil
			}
		}
	}
	if plan.CrewJobID != "" {
		if job, ok, err := s.store.GetCrewJob(ctx, plan.CrewJobID); err == nil && ok {
			for _, seat := range job.Seats {
				if seat.SessionID == "" {
					continue
				}
				if sess, ok, err := s.store.GetSession(ctx, seat.SessionID); err == nil && ok {
					if p := strings.TrimSpace(sess.Metadata.WorkspacePath); p != "" {
						return p, nil
					}
				}
			}
		}
	}
	return s.resolveProjectRoot(ctx, string(plan.ProjectID))
}

func (s *Service) hydrateProposalView(ctx context.Context, root string, prop store.SpecProposal) SpecProposalView {
	targetDir, err := s.resolveProposalTargetDir(ctx, prop)
	if err != nil || targetDir == "" {
		targetDir = root
	}
	view := SpecProposalView{
		SpecProposal: prop,
		TargetDir:    targetDir,
	}
	if absPath, err := resolveContainedPath(targetDir, prop.RelPath); err == nil {
		curBytes, readErr := os.ReadFile(absPath)
		if readErr == nil {
			view.CurrentHash = sha256Hex(curBytes)
			if prop.Kind == "edit" && prop.BaseHash != "" && view.CurrentHash != prop.BaseHash {
				view.Stale = true
			}
		} else if os.IsNotExist(readErr) && prop.Kind == "edit" && prop.BaseHash != "" {
			view.Stale = true
		}
		view.Patch = buildUnifiedPatch(ctx, targetDir, prop.RelPath, string(curBytes), prop.NewText)
	}
	return view
}

func buildUnifiedPatch(ctx context.Context, workDir, relPath, oldText, newText string) string {
	tmpDir, err := os.MkdirTemp("", "ao-spec-diff-*")
	if err != nil {
		return ""
	}
	defer func() { _ = os.RemoveAll(tmpDir) }()

	oldFile := filepath.Join(tmpDir, "before.md")
	newFile := filepath.Join(tmpDir, "after.md")
	if err := os.WriteFile(oldFile, []byte(oldText), 0o600); err != nil {
		return ""
	}
	if err := os.WriteFile(newFile, []byte(newText), 0o600); err != nil {
		return ""
	}
	out, err := gitexec.DiffNoIndex(ctx, workDir, oldFile, newFile)
	if err != nil {
		return simpleUnifiedDiff(relPath, oldText, newText)
	}
	if out == "" {
		return ""
	}
	oldSlash := strings.TrimPrefix(filepath.ToSlash(oldFile), "/")
	newSlash := strings.TrimPrefix(filepath.ToSlash(newFile), "/")
	out = strings.ReplaceAll(out, "a/"+oldSlash, "a/"+relPath)
	out = strings.ReplaceAll(out, "b/"+newSlash, "b/"+relPath)
	out = strings.ReplaceAll(out, oldFile, "a/"+relPath)
	out = strings.ReplaceAll(out, newFile, "b/"+relPath)
	return out
}

func simpleUnifiedDiff(relPath, oldText, newText string) string {
	if oldText == newText {
		return ""
	}
	oldLines := strings.Split(strings.TrimSuffix(oldText, "\n"), "\n")
	if oldText == "" {
		oldLines = nil
	}
	newLines := strings.Split(strings.TrimSuffix(newText, "\n"), "\n")
	if newText == "" {
		newLines = nil
	}
	var b strings.Builder
	fmt.Fprintf(&b, "--- a/%s\n+++ b/%s\n@@ -1,%d +1,%d @@\n", relPath, relPath, len(oldLines), len(newLines))
	for _, line := range oldLines {
		b.WriteString("-" + line + "\n")
	}
	for _, line := range newLines {
		b.WriteString("+" + line + "\n")
	}
	return b.String()
}
