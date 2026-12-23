// Fork addition (Plans): structured plan model, states, and coded validation.
package domain

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
)

// StructuredPlanState defines the StructuredPlanState type.
type StructuredPlanState string

// StructuredPlanProposed and related constants.
const (
	StructuredPlanProposed  StructuredPlanState = "proposed"
	StructuredPlanApproved  StructuredPlanState = "approved"
	StructuredPlanRunning   StructuredPlanState = "running"
	StructuredPlanFinished  StructuredPlanState = "finished"
	StructuredPlanCancelled StructuredPlanState = "cancelled"
)

// StructuredPlanFeatureRelation defines the StructuredPlanFeatureRelation type.
type StructuredPlanFeatureRelation string

// PlanFeatureAdds and related constants.
const (
	PlanFeatureAdds    StructuredPlanFeatureRelation = "adds"
	PlanFeatureChanges StructuredPlanFeatureRelation = "changes"
)

// StructuredPlanStepState defines the StructuredPlanStepState type.
type StructuredPlanStepState string

// StructuredStepPending and related constants.
const (
	StructuredStepPending  StructuredPlanStepState = "pending"
	StructuredStepRunning  StructuredPlanStepState = "running"
	StructuredStepRan      StructuredPlanStepState = "ran"
	StructuredStepChecked  StructuredPlanStepState = "checked"
	StructuredStepFailed   StructuredPlanStepState = "failed"
	StructuredStepBlocked  StructuredPlanStepState = "blocked"
	StructuredStepAccepted StructuredPlanStepState = "accepted"
)

// StructuredPlanCheckKind defines the StructuredPlanCheckKind type.
type StructuredPlanCheckKind string

// PlanCheckCommand and related constants.
const (
	PlanCheckCommand StructuredPlanCheckKind = "command"
	PlanCheckCI      StructuredPlanCheckKind = "ci"
	PlanCheckManual  StructuredPlanCheckKind = "manual"
	PlanCheckReview  StructuredPlanCheckKind = "review"
)

// StructuredPlanCheckState defines the StructuredPlanCheckState type.
type StructuredPlanCheckState string

// PlanCheckPending and related constants.
const (
	PlanCheckPending  StructuredPlanCheckState = "pending"
	PlanCheckRan      StructuredPlanCheckState = "ran"
	PlanCheckChecked  StructuredPlanCheckState = "checked"
	PlanCheckFailed   StructuredPlanCheckState = "failed"
	PlanCheckAccepted StructuredPlanCheckState = "accepted"
)

// StructuredPlanRevisionState defines the StructuredPlanRevisionState type.
type StructuredPlanRevisionState string

// PlanRevisionProposed and related constants.
const (
	PlanRevisionProposed       StructuredPlanRevisionState = "proposed"
	PlanRevisionApproved       StructuredPlanRevisionState = "approved"
	PlanRevisionChangeProposed StructuredPlanRevisionState = "change_proposed"
)

// StructuredPlanErrorCode defines the StructuredPlanErrorCode type.
type StructuredPlanErrorCode string

// ErrPlanTitleMissing and related constants.
const (
	ErrPlanTitleMissing            StructuredPlanErrorCode = "PLAN_TITLE_MISSING"
	ErrPlanFeaturesEmpty           StructuredPlanErrorCode = "PLAN_FEATURES_EMPTY"
	ErrPlanFeatureIDInvalid        StructuredPlanErrorCode = "PLAN_FEATURE_ID_INVALID"
	ErrPlanFeatureDuplicate        StructuredPlanErrorCode = "PLAN_FEATURE_DUPLICATE"
	ErrPlanFeatureRelationInvalid  StructuredPlanErrorCode = "PLAN_FEATURE_RELATION_INVALID"
	ErrPlanFeatureDraftMissing     StructuredPlanErrorCode = "PLAN_FEATURE_DRAFT_MISSING"
	ErrPlanFeatureDraftInvalid     StructuredPlanErrorCode = "PLAN_FEATURE_DRAFT_INVALID"
	ErrPlanStepsEmpty              StructuredPlanErrorCode = "PLAN_STEPS_EMPTY"
	ErrPlanStepIDInvalid           StructuredPlanErrorCode = "PLAN_STEP_ID_INVALID"
	ErrPlanStepIDDuplicate         StructuredPlanErrorCode = "PLAN_STEP_ID_DUPLICATE"
	ErrPlanStepTitleMissing        StructuredPlanErrorCode = "PLAN_STEP_TITLE_MISSING"
	ErrPlanStepNeedUnknown         StructuredPlanErrorCode = "PLAN_STEP_NEED_UNKNOWN"
	ErrPlanStepCycle               StructuredPlanErrorCode = "PLAN_STEP_CYCLE"
	ErrPlanStepChecksEmpty         StructuredPlanErrorCode = "PLAN_STEP_CHECKS_EMPTY"
	ErrPlanStepOwnerInvalid        StructuredPlanErrorCode = "PLAN_STEP_OWNER_INVALID"
	ErrPlanRequirementRefInvalid   StructuredPlanErrorCode = "PLAN_REQUIREMENT_REF_INVALID"
	ErrPlanCheckIDInvalid          StructuredPlanErrorCode = "PLAN_CHECK_ID_INVALID"
	ErrPlanCheckIDDuplicate        StructuredPlanErrorCode = "PLAN_CHECK_ID_DUPLICATE"
	ErrPlanCheckTextMissing        StructuredPlanErrorCode = "PLAN_CHECK_TEXT_MISSING"
	ErrPlanCheckKindInvalid        StructuredPlanErrorCode = "PLAN_CHECK_KIND_INVALID"
	ErrPlanCheckProofMissing       StructuredPlanErrorCode = "PLAN_CHECK_PROOF_MISSING"
	ErrPlanCheckRequirementUnknown StructuredPlanErrorCode = "PLAN_CHECK_REQUIREMENT_UNKNOWN"
)

// StructuredPlanValidationError defines the StructuredPlanValidationError type.
type StructuredPlanValidationError struct {
	Code    StructuredPlanErrorCode `json:"code"`
	Message string                  `json:"message"`
}

func (e *StructuredPlanValidationError) Error() string {
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// StructuredPlanFeature defines the StructuredPlanFeature type.
type StructuredPlanFeature struct {
	PlanID    string                        `json:"planId,omitempty"`
	FeatureID string                        `json:"featureId"`
	Position  int                           `json:"position"`
	Relation  StructuredPlanFeatureRelation `json:"relation"`
	Draft     string                        `json:"draft,omitempty"`
	Area      string                        `json:"area,omitempty"`
	Slug      string                        `json:"slug,omitempty"`
	Path      string                        `json:"path,omitempty"`
}

// StructuredPlanCheckEvidence defines the StructuredPlanCheckEvidence type.
type StructuredPlanCheckEvidence struct {
	ActivityID    string     `json:"activityId,omitempty"`
	ExitCode      *int       `json:"exitCode,omitempty"`
	StartedAt     *time.Time `json:"startedAt,omitempty"`
	EndedAt       *time.Time `json:"endedAt,omitempty"`
	OutputTail    string     `json:"outputTail,omitempty"`
	ReportedValue string     `json:"reportedValue,omitempty"`
	CommitSHA     string     `json:"commitSha,omitempty"`
	Source        string     `json:"source,omitempty"`
	Note          string     `json:"note,omitempty"`
}

// StructuredPlanCheck defines the StructuredPlanCheck type.
type StructuredPlanCheck struct {
	ID          string                       `json:"id"`
	PlanID      string                       `json:"planId,omitempty"`
	StepID      string                       `json:"stepId"`
	Position    int                          `json:"position"`
	Text        string                       `json:"text"`
	Requirement string                       `json:"requirement,omitempty"`
	Limit       string                       `json:"limit,omitempty"`
	Kind        StructuredPlanCheckKind      `json:"kind"`
	Proof       string                       `json:"proof,omitempty"`
	State       StructuredPlanCheckState     `json:"state"`
	Evidence    *StructuredPlanCheckEvidence `json:"evidence,omitempty"`
	DecidedBy   string                       `json:"decidedBy,omitempty"`
	DecidedAt   *time.Time                   `json:"decidedAt,omitempty"`
}

// StructuredPlanStep defines the StructuredPlanStep type.
type StructuredPlanStep struct {
	PlanID                string                  `json:"planId,omitempty"`
	ID                    string                  `json:"id"`
	Position              int                     `json:"position"`
	Title                 string                  `json:"title"`
	Owner                 string                  `json:"owner,omitempty"`
	Needs                 []string                `json:"needs"`
	Requirements          []string                `json:"requirements"`
	State                 StructuredPlanStepState `json:"state"`
	StartedAt             *time.Time              `json:"startedAt,omitempty"`
	RanAt                 *time.Time              `json:"ranAt,omitempty"`
	CheckedAt             *time.Time              `json:"checkedAt,omitempty"`
	TimeFromFirstActivity bool                    `json:"timeFromFirstActivity,omitempty"`
	Tries                 int                     `json:"tries"`
	Note                  string                  `json:"note,omitempty"`
	Checks                []StructuredPlanCheck   `json:"checks"`
}

// StructuredPlan defines the StructuredPlan type.
type StructuredPlan struct {
	ID                    string                  `json:"id"`
	ProjectID             ProjectID               `json:"projectId"`
	SessionID             SessionID               `json:"sessionId,omitempty"`
	ConversationID        string                  `json:"conversationId,omitempty"`
	CrewJobID             string                  `json:"crewJobId,omitempty"`
	Title                 string                  `json:"title"`
	Why                   string                  `json:"why,omitempty"`
	State                 StructuredPlanState     `json:"state"`
	Revision              int                     `json:"revision"`
	ApprovedRevision      int                     `json:"approvedRevision"`
	PendingChangeRevision int                     `json:"pendingChangeRevision,omitempty"`
	ProposedBy            string                  `json:"proposedBy,omitempty"`
	ApprovedAt            *time.Time              `json:"approvedAt,omitempty"`
	FinishedAt            *time.Time              `json:"finishedAt,omitempty"`
	CreatedAt             time.Time               `json:"createdAt"`
	UpdatedAt             time.Time               `json:"updatedAt"`
	Features              []StructuredPlanFeature `json:"features"`
	Steps                 []StructuredPlanStep    `json:"steps"`
	Rules                 []PlanRuleText          `json:"rules,omitempty" description:"Only when a step was just started: the exact text of the rules it delivers"`
	ProposedAt            *time.Time              `json:"-"`
	ConsumedApprovalIDs   []string                `json:"-"`
}

// PlanRuleText is the exact text of a rule a plan step delivers.
type PlanRuleText struct {
	Ref  string `json:"ref"`
	Text string `json:"text"`
}

// IsActive reports whether the plan is approved or running.
func (p StructuredPlan) IsActive() bool {
	return p.State == StructuredPlanApproved || p.State == StructuredPlanRunning
}

// HasConsumedApproval reports whether approval activity id was already reconciled.
func (p StructuredPlan) HasConsumedApproval(id string) bool {
	return id != "" && slices.Contains(p.ConsumedApprovalIDs, id)
}

// AddConsumedApproval records approval activity id so it cannot replay on later proposals.
func (p *StructuredPlan) AddConsumedApproval(id string) {
	if id != "" && !p.HasConsumedApproval(id) {
		p.ConsumedApprovalIDs = append(p.ConsumedApprovalIDs, id)
	}
}

// StructuredPlanRevision defines the StructuredPlanRevision type.
type StructuredPlanRevision struct {
	PlanID     string                      `json:"planId"`
	Revision   int                         `json:"revision"`
	State      StructuredPlanRevisionState `json:"state"`
	PlanJSON   string                      `json:"planJson"`
	RecordedAt time.Time                   `json:"recordedAt"`
}

// StructuredPlanValidationOptions defines the StructuredPlanValidationOptions type.
type StructuredPlanValidationOptions struct {
	WaiveEmptyChecks bool
	CrewMemberIDs    map[string]struct{}
	ValidateDraft    func(featureID, draft string) error
}

var (
	structuredStepIDRegex = regexp.MustCompile(`^[a-z0-9-]{1,40}$`)
	structuredFeatureIDRe = regexp.MustCompile(`^F-[1-9]\d*$`)
	structuredReqRefRe    = regexp.MustCompile(`^(F-[1-9]\d*)[ \t]+(R-[1-9]\d*)$`)
)

// ValidStructuredStepID handles ValidStructuredStepID.
func ValidStructuredStepID(id string) bool {
	return structuredStepIDRegex.MatchString(id)
}

// ParseRequirementRef handles ParseRequirementRef.
func ParseRequirementRef(ref string) (string, string, bool) {
	m := structuredReqRefRe.FindStringSubmatch(strings.TrimSpace(ref))
	if m == nil {
		return "", "", false
	}
	return m[1], m[2], true
}

// ValidateStructuredPlan handles ValidateStructuredPlan.
func ValidateStructuredPlan(plan StructuredPlan, opts StructuredPlanValidationOptions) *StructuredPlanValidationError {
	if strings.TrimSpace(plan.Title) == "" {
		return &StructuredPlanValidationError{Code: ErrPlanTitleMissing, Message: "plan title is required"}
	}
	if len(plan.Features) == 0 {
		return &StructuredPlanValidationError{Code: ErrPlanFeaturesEmpty, Message: "plan must list at least one feature"}
	}

	featureSet := make(map[string]StructuredPlanFeature, len(plan.Features))
	for _, feat := range plan.Features {
		fid := strings.TrimSpace(feat.FeatureID)
		if !structuredFeatureIDRe.MatchString(fid) {
			return &StructuredPlanValidationError{Code: ErrPlanFeatureIDInvalid, Message: fmt.Sprintf("invalid feature id %q", feat.FeatureID)}
		}
		if _, dup := featureSet[fid]; dup {
			return &StructuredPlanValidationError{Code: ErrPlanFeatureDuplicate, Message: fmt.Sprintf("duplicate feature id %s", fid)}
		}
		if feat.Relation != PlanFeatureAdds && feat.Relation != PlanFeatureChanges {
			return &StructuredPlanValidationError{Code: ErrPlanFeatureRelationInvalid, Message: fmt.Sprintf("invalid relation %q for %s", feat.Relation, fid)}
		}
		if feat.Relation == PlanFeatureAdds && strings.TrimSpace(feat.Draft) == "" {
			return &StructuredPlanValidationError{Code: ErrPlanFeatureDraftMissing, Message: fmt.Sprintf("feature %s adds a new spec and requires draft markdown", fid)}
		}
		if strings.TrimSpace(feat.Draft) != "" && opts.ValidateDraft != nil {
			if err := opts.ValidateDraft(fid, feat.Draft); err != nil {
				return &StructuredPlanValidationError{Code: ErrPlanFeatureDraftInvalid, Message: fmt.Sprintf("invalid spec draft for %s: %v", fid, err)}
			}
		}
		featureSet[fid] = feat
	}

	if len(plan.Steps) == 0 {
		return &StructuredPlanValidationError{Code: ErrPlanStepsEmpty, Message: "plan must include at least one step"}
	}

	stepSet := make(map[string]StructuredPlanStep, len(plan.Steps))
	checkSet := make(map[string]struct{})
	for _, step := range plan.Steps {
		if !ValidStructuredStepID(step.ID) {
			return &StructuredPlanValidationError{Code: ErrPlanStepIDInvalid, Message: fmt.Sprintf("invalid step id %q", step.ID)}
		}
		if _, dup := stepSet[step.ID]; dup {
			return &StructuredPlanValidationError{Code: ErrPlanStepIDDuplicate, Message: fmt.Sprintf("duplicate step id %q", step.ID)}
		}
		if strings.TrimSpace(step.Title) == "" {
			return &StructuredPlanValidationError{Code: ErrPlanStepTitleMissing, Message: fmt.Sprintf("step %q requires a title", step.ID)}
		}
		if len(opts.CrewMemberIDs) > 0 {
			owner := strings.TrimSpace(step.Owner)
			if _, ok := opts.CrewMemberIDs[owner]; !ok {
				return &StructuredPlanValidationError{Code: ErrPlanStepOwnerInvalid, Message: fmt.Sprintf("step %q owner %q is not a crew member", step.ID, step.Owner)}
			}
		}
		for _, reqRef := range step.Requirements {
			fid, _, ok := ParseRequirementRef(reqRef)
			if !ok {
				return &StructuredPlanValidationError{Code: ErrPlanRequirementRefInvalid, Message: fmt.Sprintf("step %q has invalid requirement ref %q", step.ID, reqRef)}
			}
			if _, listed := featureSet[fid]; !listed {
				return &StructuredPlanValidationError{Code: ErrPlanRequirementRefInvalid, Message: fmt.Sprintf("step %q references unlisted feature %s", step.ID, fid)}
			}
		}
		if !opts.WaiveEmptyChecks && len(step.Checks) == 0 {
			return &StructuredPlanValidationError{Code: ErrPlanStepChecksEmpty, Message: fmt.Sprintf("step %q must have at least one check", step.ID)}
		}
		for _, ck := range step.Checks {
			if !ValidStructuredStepID(ck.ID) {
				return &StructuredPlanValidationError{Code: ErrPlanCheckIDInvalid, Message: fmt.Sprintf("invalid check id %q", ck.ID)}
			}
			if _, dup := checkSet[ck.ID]; dup {
				return &StructuredPlanValidationError{Code: ErrPlanCheckIDDuplicate, Message: fmt.Sprintf("duplicate check id %q", ck.ID)}
			}
			checkSet[ck.ID] = struct{}{}
			if strings.TrimSpace(ck.Text) == "" {
				return &StructuredPlanValidationError{Code: ErrPlanCheckTextMissing, Message: fmt.Sprintf("check %q requires text", ck.ID)}
			}
			switch ck.Kind {
			case PlanCheckCommand, PlanCheckCI:
				if strings.TrimSpace(ck.Proof) == "" {
					return &StructuredPlanValidationError{Code: ErrPlanCheckProofMissing, Message: fmt.Sprintf("check %q of kind %s requires proof", ck.ID, ck.Kind)}
				}
			case PlanCheckManual, PlanCheckReview:
			default:
				return &StructuredPlanValidationError{Code: ErrPlanCheckKindInvalid, Message: fmt.Sprintf("check %q has invalid kind %q", ck.ID, ck.Kind)}
			}
			if strings.TrimSpace(ck.Requirement) != "" {
				fid, _, ok := ParseRequirementRef(ck.Requirement)
				if !ok {
					return &StructuredPlanValidationError{Code: ErrPlanCheckRequirementUnknown, Message: fmt.Sprintf("check %q has invalid requirement ref %q", ck.ID, ck.Requirement)}
				}
				if _, listed := featureSet[fid]; !listed {
					return &StructuredPlanValidationError{Code: ErrPlanCheckRequirementUnknown, Message: fmt.Sprintf("check %q references unlisted feature %s", ck.ID, fid)}
				}
			}
		}
		stepSet[step.ID] = step
	}

	for _, step := range plan.Steps {
		for _, need := range step.Needs {
			if need == step.ID {
				return &StructuredPlanValidationError{Code: ErrPlanStepCycle, Message: fmt.Sprintf("step %q cannot depend on itself", step.ID)}
			}
			if _, ok := stepSet[need]; !ok {
				return &StructuredPlanValidationError{Code: ErrPlanStepNeedUnknown, Message: fmt.Sprintf("step %q depends on unknown step %q", step.ID, need)}
			}
		}
	}

	const (
		unvisited = 0
		visiting  = 1
		visited   = 2
	)
	color := make(map[string]int, len(plan.Steps))
	var dfs func(id string) bool
	dfs = func(id string) bool {
		color[id] = visiting
		for _, dep := range stepSet[id].Needs {
			if color[dep] == visiting {
				return true
			}
			if color[dep] == unvisited && dfs(dep) {
				return true
			}
		}
		color[id] = visited
		return false
	}
	for _, step := range plan.Steps {
		if color[step.ID] == unvisited && dfs(step.ID) {
			return &StructuredPlanValidationError{Code: ErrPlanStepCycle, Message: "plan steps contain a dependency cycle"}
		}
	}

	return nil
}
