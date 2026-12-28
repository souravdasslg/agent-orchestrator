// Fork addition (Specs): agent spec proposals, stale checks and diffs.
package specs

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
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
	Patch       string `json:"patch,omitempty"`
}

// ProposerNotifier sends a message about a spec proposal to a session.
type ProposerNotifier func(ctx context.Context, sessionID domain.SessionID, message string)

// SetProposerNotifier implements the SetProposerNotifier operation.
func (s *Service) SetProposerNotifier(fn ProposerNotifier) {
	s.mu.Lock()
	s.notifyProposer = fn
	s.mu.Unlock()
}

// RandomID returns a new id that starts with prefix.
func RandomID(prefix string) string {
	var raw [8]byte
	_, _ = rand.Read(raw[:])
	return prefix + "-" + hex.EncodeToString(raw[:])
}

// ProposeSpec implements the ProposeSpec operation.
func (s *Service) ProposeSpec(ctx context.Context, sessionID domain.SessionID, input ProposeSpecInput) (SpecProposalView, error) {
	sess, err := s.requireSession(ctx, sessionID)
	if err != nil {
		return SpecProposalView{}, err
	}
	planID := strings.TrimSpace(input.PlanID)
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
	}

	rawContent := withFinalNewline(input.Content)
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

	specs, err := s.currentSpecs(ctx, sess.ProjectID)
	if err != nil {
		return SpecProposalView{}, err
	}
	existing, ok := findSpec(specs, fid)
	if ok {
		kind = "edit"
		relPath = existing.RelPath
		baseHash = existing.Hash
	} else {
		kind = "new"
		ids, err := s.store.GetSpecIDs(ctx, sess.ProjectID)
		if err != nil {
			return SpecProposalView{}, err
		}
		if err := requireUnusedFeatureID(fid, specs, ids.HighestFeatureNum); err != nil {
			return SpecProposalView{}, err
		}
		if relPath == "" {
			relPath = defaultFeaturePath(input.Area, input.Slug, doc.Title)
		}
		if relPath, err = requireFreePath(relPath, specs); err != nil {
			return SpecProposalView{}, err
		}
	}

	proposedBy := string(sessionID)
	if memberID, _, ok, err := s.store.CrewSeatDetails(ctx, sessionID); err == nil && ok && memberID != "" {
		proposedBy = memberID
	}

	now := s.now().UTC()
	prop := store.SpecProposal{
		ID:         RandomID("sprop"),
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
	if err := s.store.ReplaceSpecProposal(ctx, prop); err != nil {
		return SpecProposalView{}, err
	}
	s.publish(string(sess.ProjectID))
	return proposalView(ctx, existing, prop), nil
}

// SyncPlanProposals implements the SyncPlanProposals operation.
func (s *Service) SyncPlanProposals(ctx context.Context, plan domain.StructuredPlan) error {
	if s.store == nil {
		return nil
	}
	specs, err := s.currentSpecs(ctx, plan.ProjectID)
	if err != nil {
		return err
	}
	now := s.now().UTC()
	var props []store.SpecProposal
	for _, feat := range plan.Features {
		if strings.TrimSpace(feat.Draft) == "" {
			continue
		}
		doc, err := Parse(feat.Draft)
		if err != nil {
			continue
		}
		kind := "new"
		relPath := strings.TrimSpace(feat.Path)
		baseHash := ""
		if existing, ok := findSpec(specs, feat.FeatureID); ok {
			relPath = existing.RelPath
			baseHash = existing.Hash
			if feat.Relation != domain.PlanFeatureAdds {
				kind = "edit"
			}
		}
		if relPath == "" {
			relPath = defaultFeaturePath(feat.Area, feat.Slug, doc.Title)
		}
		props = append(props, store.SpecProposal{
			ID:         RandomID("sprop"),
			ProjectID:  plan.ProjectID,
			FeatureID:  feat.FeatureID,
			RelPath:    relPath,
			Kind:       kind,
			BaseHash:   baseHash,
			NewText:    withFinalNewline(feat.Draft),
			Summary:    plan.Title,
			Reason:     plan.Why,
			ProposedBy: plan.ProposedBy,
			PlanID:     plan.ID,
			State:      "pending",
			CreatedAt:  now,
			UpdatedAt:  now,
		})
	}
	if err := s.store.ReplacePlanProposals(ctx, plan.ID, now, props); err != nil {
		return err
	}
	s.publish(string(plan.ProjectID))
	return nil
}

// ListProposals implements the ListProposals operation.
func (s *Service) ListProposals(ctx context.Context, projectID, stateFilter string) ([]SpecProposalView, error) {
	if _, err := s.requireProject(ctx, projectID); err != nil {
		return nil, err
	}
	rows, err := s.store.ListSpecProposalsByProject(ctx, domain.ProjectID(projectID), strings.TrimSpace(stateFilter))
	if err != nil {
		return nil, err
	}
	specs, err := s.currentSpecs(ctx, domain.ProjectID(projectID))
	if err != nil {
		return nil, err
	}
	out := make([]SpecProposalView, 0, len(rows))
	for _, r := range rows {
		current, _ := findSpec(specs, r.FeatureID)
		out = append(out, proposalView(ctx, current, r))
	}
	return out, nil
}

// AcceptPlanProposals saves every spec change an approved plan proposed, all or none.
func (s *Service) AcceptPlanProposals(ctx context.Context, plan domain.StructuredPlan) error {
	if s.store == nil {
		return nil
	}
	props, err := s.store.ListSpecProposalsByPlan(ctx, plan.ID)
	if err != nil {
		return err
	}
	pending := slices.DeleteFunc(props, func(p store.SpecProposal) bool { return p.State != "pending" })
	if len(pending) == 0 {
		return nil
	}
	return s.acceptProposals(ctx, string(plan.ProjectID), pending)
}

// AcceptProposal implements the AcceptProposal operation.
func (s *Service) AcceptProposal(ctx context.Context, projectID, proposalID, secret string) (SpecProposalView, error) {
	if err := s.RequireUser(secret, "accept a spec proposal"); err != nil {
		return SpecProposalView{}, err
	}
	prop, err := s.pendingProposal(ctx, projectID, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if err := s.acceptProposals(ctx, projectID, []store.SpecProposal{prop}); err != nil {
		return SpecProposalView{}, err
	}
	return s.proposalAfterDecision(ctx, projectID, proposalID)
}

func (s *Service) acceptProposals(ctx context.Context, projectID string, props []store.SpecProposal) error {
	var stale *store.SpecProposal
	err := s.write(ctx, projectID, func(w *specWrite) error {
		for _, p := range props {
			w.changes.AcceptedProposals = append(w.changes.AcceptedProposals, p.ID)
			if p.Kind == "new" {
				if _, err := w.add(p.RelPath, acceptedText(p), p.Summary, p.ProposedBy); err != nil {
					return err
				}
				continue
			}
			_, err := w.edit(p.FeatureID, p.BaseHash, p.NewText, p.Summary, p.ProposedBy)
			if errors.Is(err, errSpecChanged) {
				stale = &p
				return apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_STALE", fmt.Sprintf("Spec %s changed since proposal %s was created", p.FeatureID, p.ID), nil)
			}
			if err != nil {
				return err
			}
		}
		return nil
	})
	if stale != nil {
		s.notifyProposerOf(ctx, *stale, fmt.Sprintf("Spec proposal %s for %s is out of date because the spec changed. Read the current text and propose again.", stale.ID, stale.FeatureID))
	}
	return notPendingToAPI(err)
}

func notPendingToAPI(err error) error {
	if errors.Is(err, store.ErrSpecProposalNotPending) {
		return apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_NOT_PENDING", "This proposal was already decided", nil)
	}
	return err
}

// acceptedText is the text saved for a proposal: a feature that a plan adds starts as building.
func acceptedText(p store.SpecProposal) string {
	if p.PlanID == "" {
		return p.NewText
	}
	doc, err := Parse(p.NewText)
	if err != nil {
		return p.NewText
	}
	return withStatus(p.NewText, doc, StatusBuilding)
}

func (s *Service) proposal(ctx context.Context, projectID, proposalID string) (store.SpecProposal, error) {
	prop, ok, err := s.store.GetSpecProposal(ctx, proposalID)
	if err != nil {
		return store.SpecProposal{}, err
	}
	if !ok || string(prop.ProjectID) != projectID {
		return store.SpecProposal{}, apierr.NotFound("SPEC_PROPOSAL_NOT_FOUND", fmt.Sprintf("Unknown spec proposal %q", proposalID))
	}
	return prop, nil
}

func (s *Service) pendingProposal(ctx context.Context, projectID, proposalID string) (store.SpecProposal, error) {
	prop, err := s.proposal(ctx, projectID, proposalID)
	if err != nil {
		return store.SpecProposal{}, err
	}
	if prop.State != "pending" {
		return store.SpecProposal{}, apierr.New(apierr.KindConflict, "SPEC_PROPOSAL_NOT_PENDING", fmt.Sprintf("Proposal %s is already %s", prop.ID, prop.State), nil)
	}
	return prop, nil
}

func (s *Service) proposalAfterDecision(ctx context.Context, projectID, proposalID string) (SpecProposalView, error) {
	prop, _, err := s.store.GetSpecProposal(ctx, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	current, _, err := s.currentSpec(ctx, domain.ProjectID(projectID), prop.FeatureID)
	if err != nil {
		return SpecProposalView{}, err
	}
	return proposalView(ctx, current, prop), nil
}

// RejectProposal implements the RejectProposal operation.
func (s *Service) RejectProposal(ctx context.Context, projectID, proposalID, note, secret string) (SpecProposalView, error) {
	if err := s.RequireUser(secret, "reject a spec proposal"); err != nil {
		return SpecProposalView{}, err
	}
	prop, err := s.pendingProposal(ctx, projectID, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if err := s.store.RejectSpecProposal(ctx, prop.ID, strings.TrimSpace(note), s.now().UTC()); err != nil {
		return SpecProposalView{}, notPendingToAPI(err)
	}
	msg := fmt.Sprintf("Spec proposal %s for %s was rejected.", prop.ID, prop.FeatureID)
	if strings.TrimSpace(note) != "" {
		msg += " " + strings.TrimSpace(note)
	}
	s.notifyProposerOf(ctx, prop, msg)
	s.publish(projectID)

	return s.proposalAfterDecision(ctx, projectID, proposalID)
}

// ReplyProposal implements the ReplyProposal operation.
func (s *Service) ReplyProposal(ctx context.Context, projectID, proposalID, message, secret string) (SpecProposalView, error) {
	if err := s.RequireUser(secret, "reply to a spec proposal"); err != nil {
		return SpecProposalView{}, err
	}
	prop, err := s.proposal(ctx, projectID, proposalID)
	if err != nil {
		return SpecProposalView{}, err
	}
	if strings.TrimSpace(message) == "" {
		return SpecProposalView{}, apierr.Invalid("SPEC_REPLY_EMPTY", "message is required", nil)
	}
	if !s.notifyProposerOf(ctx, prop, fmt.Sprintf("Reply on spec proposal %s (%s): %s", prop.ID, prop.FeatureID, strings.TrimSpace(message))) {
		return SpecProposalView{}, apierr.Unavailable("SPEC_NOTIFIER_UNAVAILABLE", "Spec proposer notifier is not configured")
	}
	return s.proposalAfterDecision(ctx, projectID, proposalID)
}

// notifyProposerOf reports whether a notifier is configured, also when no session is left to hear about the proposal.
func (s *Service) notifyProposerOf(ctx context.Context, prop store.SpecProposal, message string) bool {
	s.mu.Lock()
	fn := s.notifyProposer
	s.mu.Unlock()
	if fn == nil {
		return false
	}
	if sessionID := s.proposerSession(ctx, prop); sessionID != "" {
		fn(ctx, sessionID, message)
	}
	return true
}

// proposerSession picks who hears about a proposal: its proposer, else the PM or owner of the plan's crew job, else the plan's session.
func (s *Service) proposerSession(ctx context.Context, prop store.SpecProposal) domain.SessionID {
	if proposer := domain.SessionID(strings.TrimSpace(prop.ProposedBy)); proposer != "" {
		if _, found, err := s.store.GetSession(ctx, proposer); err == nil && found {
			return proposer
		}
	}
	if prop.PlanID == "" {
		return ""
	}
	plan, found, err := s.store.GetStructuredPlan(ctx, prop.PlanID)
	if err != nil || !found {
		return ""
	}
	if plan.CrewJobID != "" {
		if job, found, err := s.store.GetCrewJob(ctx, plan.CrewJobID); err == nil && found {
			pmSeat, _ := job.SeatFor(domain.CrewPMID)
			return cmp.Or(pmSeat.SessionID, job.OwnerSessionID, plan.SessionID)
		}
	}
	return plan.SessionID
}

// proposalView adds what the user needs to decide: the difference to the current spec, if there is one, and whether it still applies.
func proposalView(ctx context.Context, current CurrentSpec, prop store.SpecProposal) SpecProposalView {
	exists := current.Doc != nil
	view := SpecProposalView{SpecProposal: prop, CurrentHash: current.Hash}
	if prop.State == "pending" {
		view.Stale = exists == (prop.Kind == "new") || (exists && current.Hash != prop.BaseHash)
	}
	view.Patch = buildUnifiedPatch(ctx, prop.RelPath, current.Content, prop.NewText)
	return view
}

func buildUnifiedPatch(ctx context.Context, relPath, oldText, newText string) string {
	if oldText == newText {
		return ""
	}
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
	out, err := gitexec.DiffNoIndex(ctx, tmpDir, oldFile, newFile)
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
