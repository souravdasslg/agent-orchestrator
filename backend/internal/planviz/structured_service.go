package planviz

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// ProposeStructuredPlanFeatureInput defines the ProposeStructuredPlanFeatureInput type.
type ProposeStructuredPlanFeatureInput struct {
	FeatureID string `json:"featureId"`
	Relation  string `json:"relation"`
	Draft     string `json:"draft,omitempty"`
	Area      string `json:"area,omitempty"`
	Slug      string `json:"slug,omitempty"`
	Path      string `json:"path,omitempty"`
}

// ProposeStructuredPlanCheckInput defines the ProposeStructuredPlanCheckInput type.
type ProposeStructuredPlanCheckInput struct {
	ID          string `json:"id"`
	StepID      string `json:"stepId,omitempty"`
	Text        string `json:"text"`
	Requirement string `json:"requirement,omitempty"`
	Limit       string `json:"limit,omitempty"`
	Kind        string `json:"kind"`
	Proof       string `json:"proof,omitempty"`
}

// ProposeStructuredPlanStepInput defines the ProposeStructuredPlanStepInput type.
type ProposeStructuredPlanStepInput struct {
	ID           string                            `json:"id"`
	Title        string                            `json:"title"`
	Owner        string                            `json:"owner,omitempty"`
	Needs        []string                          `json:"needs,omitempty"`
	Requirements []string                          `json:"requirements,omitempty"`
	Checks       []ProposeStructuredPlanCheckInput `json:"checks,omitempty"`
}

// ProposeStructuredPlanInput defines the ProposeStructuredPlanInput type.
type ProposeStructuredPlanInput struct {
	JobID            string                              `json:"jobId,omitempty"`
	Title            string                              `json:"title"`
	Why              string                              `json:"why,omitempty"`
	ProposedBy       string                              `json:"proposedBy,omitempty"`
	WaiveEmptyChecks bool                                `json:"waiveEmptyChecks,omitempty"`
	Features         []ProposeStructuredPlanFeatureInput `json:"features"`
	Steps            []ProposeStructuredPlanStepInput    `json:"steps"`
	Checks           []ProposeStructuredPlanCheckInput   `json:"checks,omitempty"`
}

// StructuredStepActionInput defines the StructuredStepActionInput type.
type StructuredStepActionInput struct {
	Action string `json:"action"`
	Note   string `json:"note,omitempty"`
}

// StructuredCheckRunInput defines the StructuredCheckRunInput type.
type StructuredCheckRunInput struct {
	ExitCode   int        `json:"exitCode"`
	StartedAt  *time.Time `json:"startedAt,omitempty"`
	EndedAt    *time.Time `json:"endedAt,omitempty"`
	OutputTail string     `json:"outputTail,omitempty"`
	Value      string     `json:"value,omitempty"`
}

// StructuredCheckClaimInput defines the StructuredCheckClaimInput type.
type StructuredCheckClaimInput struct {
	Value string `json:"value,omitempty"`
}

// StructuredCheckDecisionInput defines the StructuredCheckDecisionInput type.
type StructuredCheckDecisionInput struct {
	Decision  string `json:"decision"`
	DecidedBy string `json:"decidedBy,omitempty"`
}

// StructuredStepSendBackInput defines the StructuredStepSendBackInput type.
type StructuredStepSendBackInput struct {
	Note string `json:"note,omitempty"`
}

// VerifyApprovalSecret implements the VerifyApprovalSecret operation.
func (s *Service) VerifyApprovalSecret(candidate string) bool {
	if s == nil || s.approvalSecret == "" || candidate == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(s.approvalSecret), []byte(candidate)) == 1
}

// ProposeStructuredPlan implements the ProposeStructuredPlan operation.
func (s *Service) ProposeStructuredPlan(ctx context.Context, sessionID domain.SessionID, input ProposeStructuredPlanInput) (domain.StructuredPlan, error) {
	if s.store == nil {
		return domain.StructuredPlan{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	sess, found, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	if !found {
		return domain.StructuredPlan{}, apierr.NotFound("SESSION_NOT_FOUND", fmt.Sprintf("Unknown session %q", sessionID))
	}

	now := s.now().UTC()
	planID := SessionPlanID(sessionID)
	crewJobID := strings.TrimSpace(input.JobID)
	var crewMembers map[string]struct{}

	if crewJobID != "" {
		job, ok, err := s.store.GetCrewJob(ctx, crewJobID)
		if err != nil {
			return domain.StructuredPlan{}, err
		}
		if !ok || job.ProjectID != sess.ProjectID {
			return domain.StructuredPlan{}, apierr.NotFound("CREW_JOB_NOT_FOUND", fmt.Sprintf("Unknown crew job %q", crewJobID))
		}
		planID = CrewPlanID(crewJobID)
		members, err := s.loadCrewMembers(ctx, job.ProjectID)
		if err != nil {
			return domain.StructuredPlan{}, err
		}
		crewMembers = make(map[string]struct{}, len(members))
		for _, m := range members {
			crewMembers[m.ID] = struct{}{}
		}
	}

	knownStepIDs := make(map[string]struct{}, len(input.Steps))
	for _, st := range input.Steps {
		if id := strings.TrimSpace(st.ID); id != "" {
			knownStepIDs[id] = struct{}{}
		}
	}

	checksByStep := make(map[string][]domain.StructuredPlanCheck)
	for _, ck := range input.Checks {
		stepID := strings.TrimSpace(ck.StepID)
		if stepID == "" {
			return domain.StructuredPlan{}, apierr.Invalid("PLAN_CHECK_STEP_UNKNOWN", fmt.Sprintf("check %q is missing stepId", strings.TrimSpace(ck.ID)), nil)
		}
		if _, ok := knownStepIDs[stepID]; !ok {
			return domain.StructuredPlan{}, apierr.Invalid("PLAN_CHECK_STEP_UNKNOWN", fmt.Sprintf("check %q references unknown step %q", strings.TrimSpace(ck.ID), stepID), nil)
		}
		checksByStep[stepID] = append(checksByStep[stepID], domain.StructuredPlanCheck{
			ID:          strings.TrimSpace(ck.ID),
			StepID:      stepID,
			Text:        strings.TrimSpace(ck.Text),
			Requirement: strings.TrimSpace(ck.Requirement),
			Limit:       strings.TrimSpace(ck.Limit),
			Kind:        domain.StructuredPlanCheckKind(strings.TrimSpace(ck.Kind)),
			Proof:       strings.TrimSpace(ck.Proof),
			State:       domain.PlanCheckPending,
		})
	}

	features := make([]domain.StructuredPlanFeature, 0, len(input.Features))
	for idx, f := range input.Features {
		feat := domain.StructuredPlanFeature{
			FeatureID: strings.TrimSpace(f.FeatureID),
			Position:  idx,
			Relation:  domain.StructuredPlanFeatureRelation(strings.TrimSpace(f.Relation)),
			Draft:     f.Draft,
			Area:      strings.TrimSpace(f.Area),
			Slug:      strings.TrimSpace(f.Slug),
			Path:      strings.TrimSpace(f.Path),
		}
		if feat.Path == "" && feat.Area != "" && feat.Slug != "" {
			feat.Path = specs.FeatureFilePath(feat.Area, feat.Slug)
		}
		features = append(features, feat)
	}

	steps := make([]domain.StructuredPlanStep, 0, len(input.Steps))
	for idx, st := range input.Steps {
		stepID := strings.TrimSpace(st.ID)
		stepChecks := make([]domain.StructuredPlanCheck, 0, len(st.Checks)+len(checksByStep[stepID]))
		for cIdx, ck := range st.Checks {
			stepChecks = append(stepChecks, domain.StructuredPlanCheck{
				ID:          strings.TrimSpace(ck.ID),
				StepID:      stepID,
				Position:    cIdx,
				Text:        strings.TrimSpace(ck.Text),
				Requirement: strings.TrimSpace(ck.Requirement),
				Limit:       strings.TrimSpace(ck.Limit),
				Kind:        domain.StructuredPlanCheckKind(strings.TrimSpace(ck.Kind)),
				Proof:       strings.TrimSpace(ck.Proof),
				State:       domain.PlanCheckPending,
			})
		}
		for _, ck := range checksByStep[stepID] {
			ck.Position = len(stepChecks)
			stepChecks = append(stepChecks, ck)
		}
		owner := strings.TrimSpace(st.Owner)
		if owner == "" && crewJobID == "" {
			owner = string(sess.Harness)
		}
		steps = append(steps, domain.StructuredPlanStep{
			ID:           stepID,
			Position:     idx,
			Title:        strings.TrimSpace(st.Title),
			Owner:        owner,
			Needs:        st.Needs,
			Requirements: st.Requirements,
			State:        domain.StructuredStepPending,
			Tries:        1,
			Checks:       stepChecks,
		})
	}

	proposedBy := strings.TrimSpace(input.ProposedBy)
	if proposedBy == "" {
		proposedBy = string(sessionID)
	}

	var convID string
	if conv, err := s.store.ConversationForSession(ctx, sessionID); err == nil {
		convID = conv.ID
	}

	plan := domain.StructuredPlan{
		ID:             planID,
		ProjectID:      sess.ProjectID,
		SessionID:      sessionID,
		ConversationID: convID,
		CrewJobID:      crewJobID,
		Title:          strings.TrimSpace(input.Title),
		Why:            strings.TrimSpace(input.Why),
		State:          domain.StructuredPlanProposed,
		ProposedBy:     proposedBy,
		CreatedAt:      now,
		UpdatedAt:      now,
		ProposedAt:     &now,
		Features:       features,
		Steps:          steps,
	}

	if vErr := domain.ValidateStructuredPlan(plan, domain.StructuredPlanValidationOptions{
		WaiveEmptyChecks: input.WaiveEmptyChecks,
		CrewMemberIDs:    crewMembers,
		ValidateDraft:    ValidateSpecDraft,
	}); vErr != nil {
		return domain.StructuredPlan{}, apierr.Invalid(string(vErr.Code), vErr.Message, nil)
	}

	existing, hasExisting, err := s.store.GetStructuredPlan(ctx, planID)
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	plan.ConsumedApprovalIDs = slices.Clone(existing.ConsumedApprovalIDs)
	if hasExisting && existing.ApprovedRevision > 0 && existing.State != domain.StructuredPlanCancelled && existing.State != domain.StructuredPlanFinished {
		if _, err := s.store.ProposeStructuredPlanChange(ctx, planID, plan, now, store.DefaultMaxStructuredPlanRevisions); err != nil {
			return domain.StructuredPlan{}, err
		}
		if s.onPlanProposed != nil {
			if err := s.onPlanProposed(ctx, plan); err != nil {
				_, _, _ = s.store.MutateStructuredPlan(ctx, planID, func(p *domain.StructuredPlan) error {
					p.PendingChangeRevision = existing.PendingChangeRevision
					return nil
				})
				return domain.StructuredPlan{}, err
			}
		}
		updated, _, err := s.store.GetStructuredPlan(ctx, planID)
		return updated, err
	}

	revState := domain.PlanRevisionProposed
	fallbackAccepted := false
	if crewJobID == "" {
		if actID, acceptedAt, ok := s.recentAcceptedSwitchMode(ctx, sessionID, now, plan.HasConsumedApproval); ok {
			plan.State = domain.StructuredPlanApproved
			plan.ApprovedAt = &acceptedAt
			plan.AddConsumedApproval(actID)
			revState = domain.PlanRevisionApproved
			fallbackAccepted = true
		}
	}

	saved, err := s.store.SaveStructuredPlan(ctx, plan, revState, store.DefaultMaxStructuredPlanRevisions)
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	if s.onPlanProposed != nil {
		if err := s.onPlanProposed(ctx, saved); err != nil {
			return domain.StructuredPlan{}, err
		}
	}
	if fallbackAccepted && s.onPlanApproved != nil {
		if err := s.onPlanApproved(ctx, saved); err != nil {
			_, _, _ = s.store.MutateStructuredPlan(ctx, saved.ID, func(p *domain.StructuredPlan) error {
				p.State = domain.StructuredPlanProposed
				p.ApprovedAt = nil
				return nil
			})
			return domain.StructuredPlan{}, err
		}
	}
	return saved, nil
}

func (s *Service) resolvePlanForSession(ctx context.Context, sessionID domain.SessionID) (domain.StructuredPlan, string, error) {
	if plan, ok, err := s.store.GetStructuredPlanBySession(ctx, sessionID); err != nil {
		return domain.StructuredPlan{}, "", err
	} else if ok {
		return plan, "", nil
	}
	seat, found, err := s.store.CrewJobSeatBySession(ctx, sessionID)
	if err != nil {
		return domain.StructuredPlan{}, "", err
	}
	if found && seat.JobID != "" {
		if plan, ok, err := s.store.GetStructuredPlanByCrewJob(ctx, seat.JobID); err != nil {
			return domain.StructuredPlan{}, "", err
		} else if ok {
			return plan, seat.MemberID, nil
		}
	}
	return domain.StructuredPlan{}, "", apierr.NotFound("PLAN_NOT_FOUND", "No structured plan found for this session")
}

func requireActivePlan(plan domain.StructuredPlan, action string) error {
	if plan.IsActive() {
		return nil
	}
	return apierr.New(apierr.KindConflict, "PLAN_NOT_ACTIVE", fmt.Sprintf("Plan %q is %s and cannot %s", plan.ID, plan.State, action), nil)
}

func callerCanOperateStep(plan domain.StructuredPlan, sessionID domain.SessionID, seatMemberID string, step domain.StructuredPlanStep) bool {
	if plan.SessionID != "" && plan.SessionID == sessionID {
		return true
	}
	if seatMemberID != "" && step.Owner != "" && strings.EqualFold(seatMemberID, step.Owner) {
		return true
	}
	return false
}

// ValidateSpecDraft parses a feature spec draft and verifies its frontmatter id matches featureID.
func ValidateSpecDraft(featureID, draft string) error {
	doc, err := specs.Parse(draft)
	if err != nil {
		return err
	}
	if doc.ID != featureID {
		return fmt.Errorf("draft frontmatter id %q does not match feature %q", doc.ID, featureID)
	}
	return nil
}

func (s *Service) mutatePlan(
	ctx context.Context,
	planID string,
	now time.Time,
	fn func(*domain.StructuredPlan) error,
) (domain.StructuredPlan, error) {
	updated, found, err := s.store.MutateStructuredPlan(ctx, planID, func(plan *domain.StructuredPlan) error {
		if err := fn(plan); err != nil {
			return err
		}
		recomputePlanStates(plan, now)
		plan.UpdatedAt = now
		return nil
	})
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	if !found {
		return domain.StructuredPlan{}, apierr.NotFound("PLAN_NOT_FOUND", fmt.Sprintf("Unknown plan %q", planID))
	}
	if s.onPlanUpdated != nil {
		s.onPlanUpdated(ctx, updated)
	}
	return updated, nil
}

// UpdateStructuredStep implements the UpdateStructuredStep operation.
func (s *Service) UpdateStructuredStep(ctx context.Context, sessionID domain.SessionID, stepID string, input StructuredStepActionInput) (domain.StructuredPlan, error) {
	if s.store == nil {
		return domain.StructuredPlan{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	action := strings.TrimSpace(input.Action)
	if action != "start" && action != "ran" {
		return domain.StructuredPlan{}, apierr.Invalid("PLAN_STEP_ACTION_INVALID", "action must be start or ran", nil)
	}
	plan, seatMember, err := s.resolvePlanForSession(ctx, sessionID)
	if err != nil {
		return domain.StructuredPlan{}, err
	}

	stepIdx := findStepIndex(plan.Steps, stepID)
	if stepIdx == -1 {
		return domain.StructuredPlan{}, apierr.NotFound("PLAN_STEP_NOT_FOUND", fmt.Sprintf("Unknown step %q", stepID))
	}
	if !callerCanOperateStep(plan, sessionID, seatMember, plan.Steps[stepIdx]) {
		return domain.StructuredPlan{}, apierr.New(apierr.KindForbidden, "PLAN_STEP_FORBIDDEN", "Only the step's owner session or plan session may update this step", nil)
	}
	if err := requireActivePlan(plan, "update steps"); err != nil {
		return domain.StructuredPlan{}, err
	}

	now := s.now().UTC()
	var cmds []store.PlanvizCommandActivityRow
	var prChecks []store.PlanvizPRCheckRow
	if action == "ran" {
		cmds, prChecks, err = s.ownerStepEvidence(ctx, plan, plan.Steps[stepIdx], now)
		if err != nil {
			return domain.StructuredPlan{}, err
		}
	}

	var newlyFailed []domain.StructuredPlanCheck
	var updatedStep domain.StructuredPlanStep
	updated, err := s.mutatePlan(ctx, plan.ID, now, func(p *domain.StructuredPlan) error {
		if err := requireActivePlan(*p, "update steps"); err != nil {
			return err
		}
		idx := findStepIndex(p.Steps, stepID)
		if idx == -1 {
			return apierr.NotFound("PLAN_STEP_NOT_FOUND", fmt.Sprintf("Unknown step %q", stepID))
		}
		step := &p.Steps[idx]
		if strings.TrimSpace(input.Note) != "" {
			step.Note = strings.TrimSpace(input.Note)
		}
		switch action {
		case "start":
			if step.StartedAt == nil {
				step.StartedAt = &now
			}
			step.State = domain.StructuredStepRunning
			if p.State == domain.StructuredPlanApproved {
				p.State = domain.StructuredPlanRunning
			}
		case "ran":
			if step.StartedAt == nil {
				step.StartedAt = &now
				step.TimeFromFirstActivity = true
			}
			step.RanAt = &now
			step.State = domain.StructuredStepRan
			if p.State == domain.StructuredPlanApproved {
				p.State = domain.StructuredPlanRunning
			}
			newlyFailed = applyStepEvidenceMatches(p, idx, cmds, prChecks, nil)
		}
		updatedStep = *step
		return nil
	})
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	for _, failedCheck := range newlyFailed {
		s.notifyGateFailure(ctx, updated, updatedStep, failedCheck)
	}
	if action == "start" {
		updated.Rules = s.rulesOf(ctx, updated.ProjectID, updatedStep.Requirements)
	}
	return updated, nil
}

func (s *Service) rulesOf(ctx context.Context, projectID domain.ProjectID, refs []string) []domain.PlanRuleText {
	if s.ruleTexts == nil || len(refs) == 0 {
		return nil
	}
	texts := s.ruleTexts(ctx, projectID, refs)
	var out []domain.PlanRuleText
	for _, ref := range refs {
		if text, ok := texts[ref]; ok {
			out = append(out, domain.PlanRuleText{Ref: ref, Text: text})
		}
	}
	return out
}

func findStepIndex(steps []domain.StructuredPlanStep, stepID string) int {
	for i := range steps {
		if steps[i].ID == stepID {
			return i
		}
	}
	return -1
}

// GetStructuredPlanCheckForSession implements the GetStructuredPlanCheckForSession operation.
func (s *Service) GetStructuredPlanCheckForSession(ctx context.Context, sessionID domain.SessionID, checkID string) (domain.StructuredPlanCheck, error) {
	if s.store == nil {
		return domain.StructuredPlanCheck{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	plan, seatMember, err := s.resolvePlanForSession(ctx, sessionID)
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}
	for _, st := range plan.Steps {
		for _, ck := range st.Checks {
			if ck.ID != checkID {
				continue
			}
			if !callerCanOperateStep(plan, sessionID, seatMember, st) {
				return domain.StructuredPlanCheck{}, apierr.New(apierr.KindForbidden, "PLAN_CHECK_FORBIDDEN", "Only the step's owner session or plan session may access this check", nil)
			}
			return ck, nil
		}
	}
	return domain.StructuredPlanCheck{}, apierr.NotFound("PLAN_CHECK_NOT_FOUND", fmt.Sprintf("Unknown check %q", checkID))
}

// RecordStructuredCheckRun implements the RecordStructuredCheckRun operation.
func (s *Service) RecordStructuredCheckRun(ctx context.Context, sessionID domain.SessionID, checkID string, input StructuredCheckRunInput) (domain.StructuredPlanCheck, error) {
	ck, err := s.GetStructuredPlanCheckForSession(ctx, sessionID, checkID)
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}

	now := s.now().UTC()
	exitCode := input.ExitCode
	startedAt := input.StartedAt
	if startedAt == nil {
		startedAt = &now
	}
	endedAt := input.EndedAt
	if endedAt == nil {
		endedAt = &now
	}

	var updatedCheck domain.StructuredPlanCheck
	var updatedStep domain.StructuredPlanStep
	updated, err := s.mutatePlan(ctx, ck.PlanID, now, func(plan *domain.StructuredPlan) error {
		if err := requireActivePlan(*plan, "record check runs"); err != nil {
			return err
		}
		for sIdx := range plan.Steps {
			if plan.Steps[sIdx].ID != ck.StepID {
				continue
			}
			for cIdx := range plan.Steps[sIdx].Checks {
				if plan.Steps[sIdx].Checks[cIdx].ID != checkID {
					continue
				}
				target := &plan.Steps[sIdx].Checks[cIdx]
				if target.Kind != domain.PlanCheckCommand {
					return apierr.Invalid("PLAN_CHECK_KIND_INVALID", fmt.Sprintf("Check %q has kind %q; only command checks accept recorded runs", checkID, target.Kind), nil)
				}
				if target.State == domain.PlanCheckAccepted {
					return apierr.New(apierr.KindConflict, "PLAN_CHECK_ACCEPTED", fmt.Sprintf("Check %q was already accepted", checkID), nil)
				}
				if plan.Steps[sIdx].StartedAt == nil {
					plan.Steps[sIdx].StartedAt = startedAt
					plan.Steps[sIdx].TimeFromFirstActivity = true
				}
				target.Evidence = &domain.StructuredPlanCheckEvidence{
					ExitCode:      &exitCode,
					StartedAt:     startedAt,
					EndedAt:       endedAt,
					OutputTail:    trimTail(input.OutputTail, 8192),
					ReportedValue: strings.TrimSpace(input.Value),
					Source:        "ao_plan_run",
				}
				if exitCode == 0 {
					target.State = domain.PlanCheckChecked
				} else {
					target.State = domain.PlanCheckFailed
				}
				updatedCheck = *target
				updatedStep = plan.Steps[sIdx]
				return nil
			}
		}
		return apierr.NotFound("PLAN_CHECK_NOT_FOUND", fmt.Sprintf("Unknown check %q", checkID))
	})
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}
	if updatedCheck.State == domain.PlanCheckFailed {
		s.notifyGateFailure(ctx, updated, updatedStep, updatedCheck)
	}
	return updatedCheck, nil
}

// ClaimStructuredCheck implements the ClaimStructuredCheck operation.
func (s *Service) ClaimStructuredCheck(ctx context.Context, sessionID domain.SessionID, checkID string, input StructuredCheckClaimInput) (domain.StructuredPlanCheck, error) {
	ck, err := s.GetStructuredPlanCheckForSession(ctx, sessionID, checkID)
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}
	plan, ok, err := s.store.GetStructuredPlan(ctx, ck.PlanID)
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}
	if !ok {
		return domain.StructuredPlanCheck{}, apierr.NotFound("PLAN_NOT_FOUND", "Plan not found")
	}
	if err := requireActivePlan(plan, "claim checks"); err != nil {
		return domain.StructuredPlanCheck{}, err
	}

	now := s.now().UTC()
	stepIdx := findStepIndex(plan.Steps, ck.StepID)
	if stepIdx == -1 {
		return domain.StructuredPlanCheck{}, apierr.NotFound("PLAN_STEP_NOT_FOUND", "Step not found")
	}

	cmds, prChecks, err := s.ownerStepEvidence(ctx, plan, plan.Steps[stepIdx], now)
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}

	var resultCheck domain.StructuredPlanCheck
	var updatedStep domain.StructuredPlanStep
	var newlyFailed []domain.StructuredPlanCheck
	updated, err := s.mutatePlan(ctx, ck.PlanID, now, func(p *domain.StructuredPlan) error {
		if err := requireActivePlan(*p, "claim checks"); err != nil {
			return err
		}
		idx := findStepIndex(p.Steps, ck.StepID)
		if idx == -1 {
			return apierr.NotFound("PLAN_STEP_NOT_FOUND", "Step not found")
		}
		if p.Steps[idx].StartedAt == nil {
			p.Steps[idx].StartedAt = &now
			p.Steps[idx].TimeFromFirstActivity = true
		}
		newlyFailed = applyStepEvidenceMatches(p, idx, cmds, prChecks, map[string]string{checkID: input.Value})
		updatedStep = p.Steps[idx]
		for _, c := range p.Steps[idx].Checks {
			if c.ID == checkID {
				resultCheck = c
				return nil
			}
		}
		return apierr.NotFound("PLAN_CHECK_NOT_FOUND", fmt.Sprintf("Unknown check %q", checkID))
	})
	if err != nil {
		return domain.StructuredPlanCheck{}, err
	}
	for _, failedCheck := range newlyFailed {
		s.notifyGateFailure(ctx, updated, updatedStep, failedCheck)
	}
	return resultCheck, nil
}

// ApproveStructuredPlan implements the ApproveStructuredPlan operation.
func (s *Service) ApproveStructuredPlan(ctx context.Context, planID, secret string) (domain.StructuredPlan, error) {
	if s.store == nil {
		return domain.StructuredPlan{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	if !s.VerifyApprovalSecret(secret) {
		return domain.StructuredPlan{}, apierr.New(apierr.KindForbidden, "PLAN_USER_ONLY", "Only the desktop app can approve a plan", nil)
	}
	unlock := s.lockPlanReconcile(planID)
	defer unlock()

	plan, ok, err := s.store.GetStructuredPlan(ctx, planID)
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	if !ok {
		return domain.StructuredPlan{}, apierr.NotFound("PLAN_NOT_FOUND", fmt.Sprintf("Unknown plan %q", planID))
	}

	now := s.now().UTC()
	if plan.PendingChangeRevision > 0 {
		if plan.State == domain.StructuredPlanCancelled || plan.State == domain.StructuredPlanFinished {
			return domain.StructuredPlan{}, apierr.New(apierr.KindConflict, "PLAN_NOT_APPROVABLE", fmt.Sprintf("Plan %q is %s and cannot approve changes", plan.ID, plan.State), nil)
		}
		rev, found, err := s.store.GetStructuredPlanRevision(ctx, planID, plan.PendingChangeRevision)
		if err != nil || !found {
			return domain.StructuredPlan{}, apierr.NotFound("PLAN_REVISION_NOT_FOUND", "Pending plan change revision not found")
		}
		var proposed domain.StructuredPlan
		if err := json.Unmarshal([]byte(rev.PlanJSON), &proposed); err != nil {
			return domain.StructuredPlan{}, err
		}
		prevSteps := make(map[string]domain.StructuredPlanStep, len(plan.Steps))
		for _, st := range plan.Steps {
			prevSteps[st.ID] = st
		}
		for i := range proposed.Steps {
			old, exists := prevSteps[proposed.Steps[i].ID]
			if !exists {
				continue
			}
			proposed.Steps[i].State = old.State
			proposed.Steps[i].StartedAt = old.StartedAt
			proposed.Steps[i].RanAt = old.RanAt
			proposed.Steps[i].CheckedAt = old.CheckedAt
			proposed.Steps[i].TimeFromFirstActivity = old.TimeFromFirstActivity
			proposed.Steps[i].Tries = old.Tries
			proposed.Steps[i].Note = old.Note
			oldChecks := make(map[string]domain.StructuredPlanCheck, len(old.Checks))
			for _, ck := range old.Checks {
				oldChecks[ck.ID] = ck
			}
			for c := range proposed.Steps[i].Checks {
				if ock, ok := oldChecks[proposed.Steps[i].Checks[c].ID]; ok && ock.Proof == proposed.Steps[i].Checks[c].Proof {
					proposed.Steps[i].Checks[c].State = ock.State
					proposed.Steps[i].Checks[c].Evidence = ock.Evidence
					proposed.Steps[i].Checks[c].DecidedBy = ock.DecidedBy
					proposed.Steps[i].Checks[c].DecidedAt = ock.DecidedAt
				}
			}
		}
		proposed.ID = plan.ID
		proposed.ProjectID = plan.ProjectID
		proposed.SessionID = plan.SessionID
		proposed.ConversationID = plan.ConversationID
		proposed.CrewJobID = plan.CrewJobID
		proposed.State = plan.State
		if proposed.State == domain.StructuredPlanProposed {
			proposed.State = domain.StructuredPlanApproved
		}
		proposed.ApprovedAt = &now
		proposed.PendingChangeRevision = 0
		proposed.CreatedAt = plan.CreatedAt
		proposed.ProposedAt = plan.ProposedAt
		proposed.ConsumedApprovalIDs = plan.ConsumedApprovalIDs
		proposed.UpdatedAt = now
		recomputePlanStates(&proposed, now)
		if s.onPlanApproved != nil {
			if err := s.onPlanApproved(ctx, proposed); err != nil {
				return domain.StructuredPlan{}, err
			}
		}
		saved, err := s.store.SaveStructuredPlan(ctx, proposed, domain.PlanRevisionApproved, store.DefaultMaxStructuredPlanRevisions)
		if err != nil {
			return domain.StructuredPlan{}, err
		}
		if s.onPlanUpdated != nil {
			s.onPlanUpdated(ctx, saved)
		}
		return saved, nil
	}

	if plan.State != domain.StructuredPlanProposed {
		return domain.StructuredPlan{}, apierr.New(apierr.KindConflict, "PLAN_NOT_PROPOSED", fmt.Sprintf("Plan %q is %s and cannot be approved", plan.ID, plan.State), nil)
	}

	plan.State = domain.StructuredPlanApproved
	plan.ApprovedAt = &now
	plan.UpdatedAt = now
	if s.onPlanApproved != nil {
		if err := s.onPlanApproved(ctx, plan); err != nil {
			return domain.StructuredPlan{}, err
		}
	}
	return s.store.SaveStructuredPlan(ctx, plan, domain.PlanRevisionApproved, store.DefaultMaxStructuredPlanRevisions)
}

// DecideStructuredCheck implements the DecideStructuredCheck operation.
func (s *Service) DecideStructuredCheck(ctx context.Context, planID, checkID string, input StructuredCheckDecisionInput, secret string) (domain.StructuredPlanCheck, error) {
	if s.store == nil {
		return domain.StructuredPlanCheck{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	if !s.VerifyApprovalSecret(secret) {
		return domain.StructuredPlanCheck{}, apierr.New(apierr.KindForbidden, "PLAN_USER_ONLY", "Only the desktop app can decide a plan check", nil)
	}
	decision := strings.TrimSpace(input.Decision)
	if decision != "accept" && decision != "tick" {
		return domain.StructuredPlanCheck{}, apierr.Invalid("PLAN_CHECK_DECISION_INVALID", "decision must be accept or tick", nil)
	}

	now := s.now().UTC()
	decidedBy := strings.TrimSpace(input.DecidedBy)
	if decidedBy == "" {
		decidedBy = "user"
	}

	var updated domain.StructuredPlanCheck
	if _, err := s.mutatePlan(ctx, planID, now, func(plan *domain.StructuredPlan) error {
		if err := requireActivePlan(*plan, "decide checks"); err != nil {
			return err
		}
		for sIdx := range plan.Steps {
			for cIdx := range plan.Steps[sIdx].Checks {
				if plan.Steps[sIdx].Checks[cIdx].ID != checkID {
					continue
				}
				ck := &plan.Steps[sIdx].Checks[cIdx]
				if decision == "accept" {
					ck.State = domain.PlanCheckAccepted
				} else {
					ck.State = domain.PlanCheckChecked
				}
				ck.DecidedBy = decidedBy
				ck.DecidedAt = &now
				updated = *ck
				return nil
			}
		}
		return apierr.NotFound("PLAN_CHECK_NOT_FOUND", fmt.Sprintf("Unknown check %q", checkID))
	}); err != nil {
		return domain.StructuredPlanCheck{}, err
	}
	return updated, nil
}

// SendBackStructuredStep implements the SendBackStructuredStep operation.
func (s *Service) SendBackStructuredStep(ctx context.Context, planID, stepID string, input StructuredStepSendBackInput, secret string) (domain.StructuredPlan, error) {
	if s.store == nil {
		return domain.StructuredPlan{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Plan store is unavailable", nil)
	}
	if !s.VerifyApprovalSecret(secret) {
		return domain.StructuredPlan{}, apierr.New(apierr.KindForbidden, "PLAN_USER_ONLY", "Only the desktop app can send back a plan step", nil)
	}

	now := s.now().UTC()
	var sentStep domain.StructuredPlanStep
	updated, err := s.mutatePlan(ctx, planID, now, func(plan *domain.StructuredPlan) error {
		if plan.State == domain.StructuredPlanProposed || plan.State == domain.StructuredPlanCancelled {
			return apierr.New(apierr.KindConflict, "PLAN_NOT_ACTIVE", fmt.Sprintf("Plan %q is %s and cannot send back steps", plan.ID, plan.State), nil)
		}
		idx := findStepIndex(plan.Steps, stepID)
		if idx == -1 {
			return apierr.NotFound("PLAN_STEP_NOT_FOUND", fmt.Sprintf("Unknown step %q", stepID))
		}
		plan.Steps[idx].State = domain.StructuredStepRunning
		plan.Steps[idx].CheckedAt = nil
		plan.Steps[idx].RanAt = nil
		plan.Steps[idx].Tries++
		if strings.TrimSpace(input.Note) != "" {
			plan.Steps[idx].Note = strings.TrimSpace(input.Note)
		}
		for c := range plan.Steps[idx].Checks {
			ck := &plan.Steps[idx].Checks[c]
			switch ck.State {
			case domain.PlanCheckChecked, domain.PlanCheckAccepted, domain.PlanCheckFailed, domain.PlanCheckRan:
				ck.State = domain.PlanCheckPending
				ck.DecidedBy = ""
				ck.DecidedAt = nil
			}
		}
		if plan.State == domain.StructuredPlanFinished {
			plan.State = domain.StructuredPlanRunning
			plan.FinishedAt = nil
		}
		sentStep = plan.Steps[idx]
		return nil
	})
	if err != nil {
		return domain.StructuredPlan{}, err
	}
	if s.onGateNotice != nil {
		msg := fmt.Sprintf("Step sent back: %s", sentStep.Title)
		if strings.TrimSpace(input.Note) != "" {
			msg += " — " + strings.TrimSpace(input.Note)
		}
		s.onGateNotice(ctx, updated, sentStep, s.resolveStepOwnerSession(ctx, updated, sentStep), msg)
	}
	return updated, nil
}

func recomputePlanStates(plan *domain.StructuredPlan, now time.Time) {
	failedIDs := make(map[string]bool)
	for i := range plan.Steps {
		st := &plan.Steps[i]
		hasFailed := false
		allPassed := len(st.Checks) > 0
		anyAccepted := false
		for _, ck := range st.Checks {
			switch ck.State {
			case domain.PlanCheckFailed:
				hasFailed = true
				allPassed = false
			case domain.PlanCheckAccepted:
				anyAccepted = true
			case domain.PlanCheckChecked:
			default:
				allPassed = false
			}
		}
		switch {
		case hasFailed:
			st.State = domain.StructuredStepFailed
			st.CheckedAt = nil
			failedIDs[st.ID] = true
		case allPassed && len(st.Checks) > 0:
			if anyAccepted {
				st.State = domain.StructuredStepAccepted
			} else {
				st.State = domain.StructuredStepChecked
			}
			if st.CheckedAt == nil {
				st.CheckedAt = &now
			}
		case len(st.Checks) == 0 && st.State == domain.StructuredStepRan:
			st.State = domain.StructuredStepChecked
			if st.CheckedAt == nil {
				st.CheckedAt = &now
			}
		case st.State == domain.StructuredStepFailed:
			st.State = domain.StructuredStepRunning
		case (st.State == domain.StructuredStepChecked || st.State == domain.StructuredStepAccepted) && (len(st.Checks) > 0 || st.RanAt == nil):
			if st.StartedAt != nil {
				st.State = domain.StructuredStepRunning
			} else {
				st.State = domain.StructuredStepPending
			}
			st.CheckedAt = nil
		}
	}

	// Propagate blocked state transitively to downstream steps depending on failed/blocked steps.
	blockedIDs := make(map[string]bool, len(failedIDs))
	for id := range failedIDs {
		blockedIDs[id] = true
	}
	changed := true
	for changed {
		changed = false
		for i := range plan.Steps {
			st := &plan.Steps[i]
			if blockedIDs[st.ID] || st.State == domain.StructuredStepChecked || st.State == domain.StructuredStepAccepted {
				continue
			}
			for _, dep := range st.Needs {
				if blockedIDs[dep] {
					st.State = domain.StructuredStepBlocked
					blockedIDs[st.ID] = true
					changed = true
					break
				}
			}
		}
	}
	// Unblock steps whose dependencies are no longer failed or blocked.
	for i := range plan.Steps {
		st := &plan.Steps[i]
		if st.State == domain.StructuredStepBlocked && !blockedIDs[st.ID] {
			st.State = domain.StructuredStepPending
		}
	}

	// Update overall plan state.
	if plan.State == domain.StructuredPlanApproved || plan.State == domain.StructuredPlanRunning || plan.State == domain.StructuredPlanFinished {
		allClosed := len(plan.Steps) > 0
		anyActive := false
		for _, st := range plan.Steps {
			if st.State != domain.StructuredStepChecked && st.State != domain.StructuredStepAccepted {
				allClosed = false
			}
			if st.State != domain.StructuredStepPending {
				anyActive = true
			}
		}
		if allClosed {
			plan.State = domain.StructuredPlanFinished
			if plan.FinishedAt == nil {
				plan.FinishedAt = &now
			}
		} else if anyActive || plan.State == domain.StructuredPlanFinished {
			plan.State = domain.StructuredPlanRunning
			plan.FinishedAt = nil
		}
	}
}

func trimTail(s string, maxBytes int) string {
	if len(s) <= maxBytes {
		return s
	}
	return s[len(s)-maxBytes:]
}

func (s *Service) buildStructuredPlanSummary(sp domain.StructuredPlan, projectName string) PlanSummary {
	source := SourceSession
	if sp.CrewJobID != "" {
		source = SourceCrew
	}
	state := StateIdle
	switch sp.State {
	case domain.StructuredPlanProposed:
		state = StateWaiting
	case domain.StructuredPlanApproved, domain.StructuredPlanRunning:
		state = StateRunning
	case domain.StructuredPlanFinished:
		state = StateFinished
	}

	done := 0
	failedChecks := 0
	hasFailedGate := false
	failedStepID := ""
	failedStepPos := 0
	current := ""
	stepStates := make([]StepStatus, 0, len(sp.Steps))
	var startedAt *time.Time
	for idx, st := range sp.Steps {
		if st.StartedAt != nil && (startedAt == nil || st.StartedAt.Before(*startedAt)) {
			ts := *st.StartedAt
			startedAt = &ts
		}
		switch st.State {
		case domain.StructuredStepChecked, domain.StructuredStepAccepted:
			done++
			stepStates = append(stepStates, StepCompleted)
		case domain.StructuredStepRunning, domain.StructuredStepRan:
			if current == "" {
				current = st.Title
			}
			stepStates = append(stepStates, StepInProgress)
		case domain.StructuredStepFailed:
			hasFailedGate = true
			if failedStepID == "" {
				failedStepID = st.ID
				failedStepPos = idx + 1
			}
			if current == "" {
				current = st.Title
			}
			stepStates = append(stepStates, StepInProgress)
		default:
			stepStates = append(stepStates, StepPending)
		}
		for _, ck := range st.Checks {
			if ck.State == domain.PlanCheckFailed {
				failedChecks++
			}
		}
	}
	updatedAt := sp.UpdatedAt
	return PlanSummary{
		ID:            sp.ID,
		Source:        source,
		Title:         sp.Title,
		ProjectID:     string(sp.ProjectID),
		ProjectName:   projectName,
		SessionID:     string(sp.SessionID),
		JobID:         sp.CrewJobID,
		State:         state,
		Current:       current,
		Done:          done,
		Total:         len(sp.Steps),
		StartedAt:     startedAt,
		UpdatedAt:     &updatedAt,
		StepStates:    stepStates,
		Structured:    true,
		PendingChange: sp.PendingChangeRevision > 0,
		FailedChecks:  failedChecks,
		HasFailedGate: hasFailedGate,
		FailedStepID:  failedStepID,
		FailedStepPos: failedStepPos,
	}
}

func (s *Service) buildStructuredPlanDetail(ctx context.Context, sp domain.StructuredPlan, projectName string) PlanDetail {
	summary := s.buildStructuredPlanSummary(sp, projectName)

	var membersByID map[string]MemberFace
	if sp.CrewJobID != "" {
		if members, err := s.loadCrewMembers(ctx, sp.ProjectID); err == nil {
			membersByID = make(map[string]MemberFace, len(members))
			for _, m := range members {
				face := MemberFace{ID: m.ID, Name: m.Name, Role: string(m.Role), Look: m.Look}
				membersByID[m.ID] = face
				summary.Faces = append(summary.Faces, face)
			}
		}
	}

	steps := make([]TimedStep, 0, len(sp.Steps))
	edges := make([]PlanEdge, 0)
	for idx, st := range sp.Steps {
		status := StepPending
		switch st.State {
		case domain.StructuredStepChecked, domain.StructuredStepAccepted:
			status = StepCompleted
		case domain.StructuredStepRunning, domain.StructuredStepRan, domain.StructuredStepFailed:
			status = StepInProgress
		}
		var owner *MemberFace
		if f, ok := membersByID[st.Owner]; ok {
			fc := f
			owner = &fc
		}
		endedAt := st.CheckedAt
		if endedAt == nil {
			endedAt = st.RanAt
		}
		steps = append(steps, TimedStep{
			Index:           idx,
			TaskID:          st.ID,
			Text:            st.Title,
			Status:          status,
			Owner:           owner,
			Note:            st.Note,
			StartedAt:       st.StartedAt,
			EndedAt:         endedAt,
			AddedAtRevision: 1,
		})
		for _, dep := range st.Needs {
			edges = append(edges, PlanEdge{FromID: dep, ToID: st.ID})
		}
	}

	var pendingChange *domain.StructuredPlan
	if sp.PendingChangeRevision > 0 {
		if rev, ok, err := s.store.GetStructuredPlanRevision(ctx, sp.ID, sp.PendingChangeRevision); err == nil && ok {
			var decoded domain.StructuredPlan
			if json.Unmarshal([]byte(rev.PlanJSON), &decoded) == nil {
				pendingChange = &decoded
			}
		}
	}

	spCopy := sp
	detail := PlanDetail{
		PlanSummary:       summary,
		Explanation:       sp.Why,
		ApprovedAt:        sp.ApprovedAt,
		Steps:             steps,
		Edges:             edges,
		Revision:          sp.Revision,
		StructuredPlan:    &spCopy,
		PendingChangePlan: pendingChange,
	}

	if revs, err := s.store.ListStructuredPlanRevisions(ctx, sp.ID); err == nil && len(revs) > 0 {
		detail.Revisions = make([]RevisionSummary, 0, len(revs))
		for _, r := range revs {
			var snap domain.StructuredPlan
			_ = json.Unmarshal([]byte(r.PlanJSON), &snap)
			detail.Revisions = append(detail.Revisions, RevisionSummary{
				Revision:   r.Revision,
				RecordedAt: r.RecordedAt,
				StepCount:  len(snap.Steps),
			})
		}
	}
	if latestRev, ok, err := s.store.GetLatestPlanReview(ctx, sp.ID); err == nil && ok {
		revCopy := latestRev
		detail.LatestReview = &revCopy
	}

	return detail
}

// StructuredPlanNotFoundError reports whether err is a structured plan not-found error.
func StructuredPlanNotFoundError(err error) bool {
	var apiErr *apierr.Error
	return errors.As(err, &apiErr) && apiErr.Kind == apierr.KindNotFound
}
