// Fork addition (Specs): how an agent session reads the specs of its project.
package specs

import (
	"context"
	"fmt"
	"slices"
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
	// Matches are the rules a search found, each in one sentence.
	Matches []ShortRule `json:"matches,omitempty"`
}

// SpecText is the text of one feature spec: its short version, some of its exact rules, or all of it.
type SpecText struct {
	FeatureID string `json:"featureId"`
	Version   int    `json:"version"`
	Content   string `json:"content"`
}

// ReadInput says how much of a spec to read. Without anything it is the short version.
type ReadInput struct {
	Rules []string
	Full  bool
}

// ListSessionSpecs lists the specs of a session's project, or finds the rules about words or files.
func (s *Service) ListSessionSpecs(ctx context.Context, sessionID domain.SessionID, find FindInput) ([]SpecOutline, error) {
	specs, err := s.sessionSpecs(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	if !find.empty() {
		return findRules(specs, find), nil
	}
	out := make([]SpecOutline, 0, len(specs))
	for _, spec := range specs {
		out = append(out, outlineOf(spec))
	}
	return out, nil
}

func outlineOf(spec currentSpec) SpecOutline {
	area, _, _ := ValidateFeaturePath(spec.RelPath)
	return SpecOutline{
		FeatureID: spec.FeatureID, Title: spec.doc.Title, Area: area, Status: spec.doc.Status,
		Summary: spec.doc.Short().Summary, Rules: len(spec.doc.Requirements),
	}
}

// GetSessionSpec returns the current text of one spec in a session's project.
func (s *Service) GetSessionSpec(ctx context.Context, sessionID domain.SessionID, featureID string, in ReadInput) (SpecText, error) {
	specs, err := s.sessionSpecs(ctx, sessionID)
	if err != nil {
		return SpecText{}, err
	}
	spec, ok := findSpec(specs, strings.ToUpper(strings.TrimSpace(featureID)))
	if !ok {
		return SpecText{}, apierr.NotFound("SPEC_NOT_FOUND", fmt.Sprintf("This project has no spec %q", featureID))
	}
	out := SpecText{FeatureID: spec.FeatureID, Version: spec.Version}
	switch {
	case in.Full:
		out.Content = spec.Content
	case len(in.Rules) > 0:
		out.Content, err = exactRules(spec, in.Rules)
	default:
		out.Content = shortText(spec, s.outdatedRules(ctx, spec))
	}
	return out, err
}

func (s *Service) outdatedRules(ctx context.Context, spec currentSpec) string {
	states := s.requirementStatesByKey(ctx, spec.ProjectID)
	var reasons []string
	rules := map[string][]string{}
	for _, r := range spec.doc.Requirements {
		if st := states[spec.FeatureID+" "+r.ID]; st.State == "recheck" {
			if len(rules[st.RecheckReason]) == 0 {
				reasons = append(reasons, st.RecheckReason)
			}
			rules[st.RecheckReason] = append(rules[st.RecheckReason], r.ID)
		}
	}
	for i, reason := range reasons {
		reasons[i] = strings.Join(rules[reason], ", ") + " (" + reason + ")"
	}
	return strings.Join(reasons, "; ")
}

func exactRules(spec currentSpec, ids []string) (string, error) {
	var b strings.Builder
	for _, id := range ids {
		i := slices.IndexFunc(spec.doc.Requirements, func(r Requirement) bool { return strings.EqualFold(r.ID, id) })
		if i < 0 {
			return "", apierr.NotFound("SPEC_RULE_NOT_FOUND", fmt.Sprintf("%s has no rule %q", spec.FeatureID, id))
		}
		r := spec.doc.Requirements[i]
		b.WriteString("- " + r.ID + " " + strings.ReplaceAll(r.Text, "\n", "\n  ") + "\n")
	}
	return b.String(), nil
}

func shortText(spec currentSpec, outdated string) string {
	short := spec.doc.Short()
	var b strings.Builder
	fmt.Fprintf(&b, "%s %s (%s)\n%s\n", spec.FeatureID, spec.doc.Title, spec.doc.Status, short.Summary)
	for _, part := range short.Parts {
		b.WriteString("\n")
		if part.Heading != "" {
			b.WriteString(part.Heading + "\n")
		}
		for _, r := range part.Rules {
			b.WriteString("- " + r.ID + " " + r.Text + "\n")
		}
	}
	if spec.doc.NotInFeature != "" {
		b.WriteString("\nNot in this feature: " + spec.doc.NotInFeature + "\n")
	}
	if outdated != "" {
		b.WriteString("\nMay be out of date, so check the code: " + outdated + "\n")
	}
	b.WriteString("\nThis is the short version. Read the exact text of the rules you work on before you change what they describe.\n")
	return b.String()
}

// RuleTexts returns the exact text of rules named like "F-2 R-3", leaving out the ones that do not exist.
func (s *Service) RuleTexts(ctx context.Context, projectID domain.ProjectID, refs []string) map[string]string {
	specs, err := s.currentSpecs(ctx, projectID)
	if err != nil {
		return nil
	}
	out := map[string]string{}
	for _, ref := range refs {
		fid, rid, ok := domain.ParseRequirementRef(strings.TrimSpace(ref))
		if !ok {
			continue
		}
		spec, ok := findSpec(specs, fid)
		if !ok {
			continue
		}
		for _, r := range spec.doc.Requirements {
			if r.ID == rid {
				out[ref] = r.Text
			}
		}
	}
	return out
}

func (s *Service) sessionSpecs(ctx context.Context, sessionID domain.SessionID) ([]currentSpec, error) {
	sess, err := s.requireSession(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	s.checkCodeSoon(ctx, string(sess.ProjectID))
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
