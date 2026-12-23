// Fork addition (Specs): how an agent session reads the specs of its project.
package specs

import (
	"context"
	"fmt"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
)

// SpecOutline is one feature in the short list an agent reads first.
type SpecOutline struct {
	FeatureID string `json:"featureId"`
	Title     string `json:"title"`
	Area      string `json:"area"`
	Status    Status `json:"status"`
	Summary   string `json:"summary,omitempty"`
	Rules     int    `json:"rules"`
}

// SpecText is the full current text of one feature spec.
type SpecText struct {
	FeatureID string `json:"featureId"`
	Version   int    `json:"version"`
	Content   string `json:"content"`
}

// ListSessionSpecs lists the specs of a session's project without their full text.
func (s *Service) ListSessionSpecs(ctx context.Context, sessionID domain.SessionID) ([]SpecOutline, error) {
	specs, err := s.sessionSpecs(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	out := make([]SpecOutline, 0, len(specs))
	for _, spec := range specs {
		area, _, _ := ValidateFeaturePath(spec.RelPath)
		outline := SpecOutline{
			FeatureID: spec.FeatureID,
			Title:     spec.doc.Title,
			Area:      area,
			Status:    spec.doc.Status,
			Rules:     len(spec.doc.Requirements),
		}
		for _, section := range spec.doc.ExtraSections {
			if strings.EqualFold(section.Heading, "Summary") {
				outline.Summary = section.Body
			}
		}
		out = append(out, outline)
	}
	return out, nil
}

// GetSessionSpec returns the current text of one spec in a session's project.
func (s *Service) GetSessionSpec(ctx context.Context, sessionID domain.SessionID, featureID string) (SpecText, error) {
	specs, err := s.sessionSpecs(ctx, sessionID)
	if err != nil {
		return SpecText{}, err
	}
	spec, ok := findSpec(specs, strings.TrimSpace(featureID))
	if !ok {
		return SpecText{}, apierr.NotFound("SPEC_NOT_FOUND", fmt.Sprintf("This project has no spec %q", featureID))
	}
	return SpecText{FeatureID: spec.FeatureID, Version: spec.Version, Content: spec.Content}, nil
}

func (s *Service) sessionSpecs(ctx context.Context, sessionID domain.SessionID) ([]currentSpec, error) {
	sess, err := s.requireSession(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	return s.currentSpecs(ctx, sess.ProjectID)
}

func (s *Service) requireSession(ctx context.Context, sessionID domain.SessionID) (domain.SessionRecord, error) {
	if s.store == nil {
		return domain.SessionRecord{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Spec store is unavailable", nil)
	}
	sess, found, err := s.store.GetSession(ctx, sessionID)
	if err != nil {
		return domain.SessionRecord{}, err
	}
	if !found {
		return domain.SessionRecord{}, apierr.NotFound("SESSION_NOT_FOUND", fmt.Sprintf("Unknown session %q", sessionID))
	}
	return sess, nil
}
