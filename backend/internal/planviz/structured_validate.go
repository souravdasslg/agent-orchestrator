package planviz

import (
	"fmt"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
)

func ValidateStructuredPlan(plan domain.StructuredPlan, opts domain.StructuredPlanValidationOptions) *domain.StructuredPlanValidationError {
	if opts.ValidateDraft == nil {
		opts.ValidateDraft = ValidateSpecDraft
	}
	return domain.ValidateStructuredPlan(plan, opts)
}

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
