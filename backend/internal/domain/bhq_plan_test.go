package domain_test

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
)

const validFeatureDraft = `---
id: F-12
title: CSV export
status: planned
---

## Why

Export reports cleanly.

## Requirements

- R-1 Any report exports as CSV
`

func baseValidPlan() domain.StructuredPlan {
	return domain.StructuredPlan{
		ID:        "session.sess-1",
		ProjectID: "proj-1",
		SessionID: "sess-1",
		Title:     "Add CSV export",
		Why:       "Let users export report tables",
		State:     domain.StructuredPlanProposed,
		Features: []domain.StructuredPlanFeature{
			{FeatureID: "F-12", Relation: domain.PlanFeatureAdds, Draft: validFeatureDraft},
			{FeatureID: "F-3", Relation: domain.PlanFeatureChanges},
		},
		Steps: []domain.StructuredPlanStep{
			{
				ID:           "step-columns",
				Title:        "Agree CSV columns",
				Owner:        "captain",
				Needs:        []string{},
				Requirements: []string{"F-12 R-1"},
				Checks: []domain.StructuredPlanCheck{
					{ID: "chk-columns", Text: "Columns documented", Requirement: "F-12 R-1", Kind: domain.PlanCheckManual},
				},
			},
			{
				ID:           "step-writer",
				Title:        "Write CSV writer",
				Owner:        "builder",
				Needs:        []string{"step-columns"},
				Requirements: []string{"F-12 R-1", "F-3 R-4"},
				Checks: []domain.StructuredPlanCheck{
					{ID: "chk-unit", Text: "Export tests pass", Requirement: "F-12 R-1", Kind: domain.PlanCheckCommand, Proof: "npm test reports/export"},
				},
			},
		},
	}
}

func TestValidateStructuredPlanAcceptsValidPlan(t *testing.T) {
	plan := baseValidPlan()
	err := domain.ValidateStructuredPlan(plan, domain.StructuredPlanValidationOptions{
		CrewMemberIDs: map[string]struct{}{"captain": {}, "builder": {}},
		ValidateDraft: planviz.ValidateSpecDraft,
	})
	require.Nil(t, err)
}

func TestValidateStructuredPlanErrorCodes(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*domain.StructuredPlan, *domain.StructuredPlanValidationOptions)
		code   domain.StructuredPlanErrorCode
	}{
		{
			name:   "missing title",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Title = "  " },
			code:   domain.ErrPlanTitleMissing,
		},
		{
			name:   "empty features",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Features = nil },
			code:   domain.ErrPlanFeaturesEmpty,
		},
		{
			name: "invalid feature id",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Features[0].FeatureID = "FEAT-1"
			},
			code: domain.ErrPlanFeatureIDInvalid,
		},
		{
			name: "duplicate feature",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Features[1].FeatureID = "F-12"
			},
			code: domain.ErrPlanFeatureDuplicate,
		},
		{
			name: "invalid feature relation",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Features[0].Relation = "deletes"
			},
			code: domain.ErrPlanFeatureRelationInvalid,
		},
		{
			name:   "missing draft on adds feature",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Features[0].Draft = "" },
			code:   domain.ErrPlanFeatureDraftMissing,
		},
		{
			name: "unparseable draft on adds feature",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Features[0].Draft = "no frontmatter"
			},
			code: domain.ErrPlanFeatureDraftInvalid,
		},
		{
			name: "draft id mismatch",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Features[0].Draft = "---\nid: F-99\ntitle: Wrong\nstatus: idea\n---\n"
			},
			code: domain.ErrPlanFeatureDraftInvalid,
		},
		{
			name:   "empty steps",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Steps = nil },
			code:   domain.ErrPlanStepsEmpty,
		},
		{
			name:   "invalid step id",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Steps[0].ID = "Step_One" },
			code:   domain.ErrPlanStepIDInvalid,
		},
		{
			name: "duplicate step id",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[1].ID = p.Steps[0].ID
			},
			code: domain.ErrPlanStepIDDuplicate,
		},
		{
			name:   "missing step title",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Steps[0].Title = "" },
			code:   domain.ErrPlanStepTitleMissing,
		},
		{
			name: "invalid crew owner",
			mutate: func(p *domain.StructuredPlan, opts *domain.StructuredPlanValidationOptions) {
				opts.CrewMemberIDs = map[string]struct{}{"captain": {}}
				p.Steps[1].Owner = "stranger"
			},
			code: domain.ErrPlanStepOwnerInvalid,
		},
		{
			name: "requirement ref unlisted feature",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[0].Requirements = []string{"F-99 R-1"}
			},
			code: domain.ErrPlanRequirementRefInvalid,
		},
		{
			name:   "empty step checks",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) { p.Steps[0].Checks = nil },
			code:   domain.ErrPlanStepChecksEmpty,
		},
		{
			name: "invalid check id",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[0].Checks[0].ID = "BAD ID"
			},
			code: domain.ErrPlanCheckIDInvalid,
		},
		{
			name: "duplicate check id",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[1].Checks[0].ID = p.Steps[0].Checks[0].ID
			},
			code: domain.ErrPlanCheckIDDuplicate,
		},
		{
			name: "missing check text",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[0].Checks[0].Text = ""
			},
			code: domain.ErrPlanCheckTextMissing,
		},
		{
			name: "invalid check kind",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[0].Checks[0].Kind = "script"
			},
			code: domain.ErrPlanCheckKindInvalid,
		},
		{
			name: "missing proof on command check",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[1].Checks[0].Proof = ""
			},
			code: domain.ErrPlanCheckProofMissing,
		},
		{
			name: "check requirement references unlisted feature",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[0].Checks[0].Requirement = "F-88 R-1"
			},
			code: domain.ErrPlanCheckRequirementUnknown,
		},
		{
			name: "unknown step dependency",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[1].Needs = []string{"non-existent"}
			},
			code: domain.ErrPlanStepNeedUnknown,
		},
		{
			name: "dependency cycle",
			mutate: func(p *domain.StructuredPlan, _ *domain.StructuredPlanValidationOptions) {
				p.Steps[0].Needs = []string{"step-writer"}
			},
			code: domain.ErrPlanStepCycle,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			plan := baseValidPlan()
			opts := domain.StructuredPlanValidationOptions{
				ValidateDraft: planviz.ValidateSpecDraft,
			}
			tc.mutate(&plan, &opts)
			err := domain.ValidateStructuredPlan(plan, opts)
			require.NotNil(t, err)
			require.Equal(t, tc.code, err.Code)
			require.True(t, errors.Is(err, err))
		})
	}
}
