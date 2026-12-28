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
	projectID, err := s.sessionProject(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	specs, err := s.currentSpecs(ctx, projectID)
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

func outlineOf(spec CurrentSpec) SpecOutline {
	return SpecOutline{
		FeatureID: spec.FeatureID, Title: spec.Doc.Title, Area: spec.Area(), Status: spec.Doc.Status,
		Summary: spec.Doc.summary(), Rules: len(spec.Doc.Requirements),
	}
}

// GetSessionSpec returns the current text of one spec in a session's project.
func (s *Service) GetSessionSpec(ctx context.Context, sessionID domain.SessionID, featureID string, in ReadInput) (SpecText, error) {
	projectID, err := s.sessionProject(ctx, sessionID)
	if err != nil {
		return SpecText{}, err
	}
	spec, ok, err := s.currentSpec(ctx, projectID, strings.ToUpper(strings.TrimSpace(featureID)))
	if err != nil {
		return SpecText{}, err
	}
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

func (s *Service) outdatedRules(ctx context.Context, spec CurrentSpec) string {
	states := s.requirementStatesByKey(ctx, spec.ProjectID)
	var reasons []string
	rules := map[string][]string{}
	for _, r := range spec.Doc.Requirements {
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

func exactRules(spec CurrentSpec, ids []string) (string, error) {
	var b strings.Builder
	for _, id := range ids {
		i := slices.IndexFunc(spec.Doc.Requirements, func(r Requirement) bool { return strings.EqualFold(r.ID, id) })
		if i < 0 {
			return "", apierr.NotFound("SPEC_RULE_NOT_FOUND", fmt.Sprintf("%s has no rule %q", spec.FeatureID, id))
		}
		r := spec.Doc.Requirements[i]
		b.WriteString("- " + r.ID + " " + strings.ReplaceAll(r.Text, "\n", "\n  ") + "\n")
	}
	return b.String(), nil
}

func shortText(spec CurrentSpec, outdated string) string {
	short := spec.Doc.Short()
	var b strings.Builder
	fmt.Fprintf(&b, "%s %s (%s)\n%s\n", spec.FeatureID, spec.Doc.Title, spec.Doc.Status, short.Summary)
	for _, part := range short.Parts {
		b.WriteString("\n")
		if part.Heading != "" {
			b.WriteString(part.Heading + "\n")
		}
		for _, r := range part.Rules {
			b.WriteString("- " + r.ID + " " + r.Text + "\n")
		}
	}
	if spec.Doc.NotInFeature != "" {
		b.WriteString("\nNot in this feature: " + spec.Doc.NotInFeature + "\n")
	}
	if outdated != "" {
		b.WriteString("\nMay be out of date, so check the code: " + outdated + "\n")
	}
	b.WriteString("\nThis is the short version. Read the exact text of the rules you work on before you change what they describe.\n")
	return b.String()
}

// RuleTexts returns the exact text of rules named like "F-2 R-3", leaving out the ones that do not exist.
func (s *Service) RuleTexts(ctx context.Context, projectID domain.ProjectID, refs []string) map[string]string {
	specs := map[string]CurrentSpec{}
	out := map[string]string{}
	for _, ref := range refs {
		fid, rid, ok := domain.ParseRequirementRef(strings.TrimSpace(ref))
		if !ok {
			continue
		}
		spec, seen := specs[fid]
		if !seen {
			var err error
			if spec, _, err = s.currentSpec(ctx, projectID, fid); err != nil {
				return nil
			}
			specs[fid] = spec
		}
		if spec.Doc == nil {
			continue
		}
		for _, r := range spec.Doc.Requirements {
			if r.ID == rid {
				out[ref] = r.Text
			}
		}
	}
	return out
}

func (s *Service) sessionProject(ctx context.Context, sessionID domain.SessionID) (domain.ProjectID, error) {
	sess, err := s.requireSession(ctx, sessionID)
	if err != nil {
		return "", err
	}
	s.checkCodeSoon(ctx, string(sess.ProjectID))
	return sess.ProjectID, nil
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
