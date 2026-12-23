// Fork addition (Specs): one write path for every spec change, saved in a single transaction with its rechecks.
package specs

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

type currentSpec struct {
	store.SpecVersion
	doc *SpecDoc
}

// specWrite is one change to a project's specs: what is there now, and what will be saved.
type specWrite struct {
	specs   []currentSpec
	ids     store.SpecIDState
	states  []store.SpecRequirementState
	now     time.Time
	changes store.SpecChanges
}

func (s *Service) currentSpecs(ctx context.Context, projectID domain.ProjectID) ([]currentSpec, error) {
	rows, err := s.store.ListCurrentSpecs(ctx, projectID)
	if err != nil {
		return nil, err
	}
	return parseSpecs(rows)
}

func parseSpecs(rows []store.SpecVersion) ([]currentSpec, error) {
	out := make([]currentSpec, 0, len(rows))
	for _, row := range rows {
		doc, err := Parse(row.Content)
		if err != nil {
			return nil, fmt.Errorf("saved spec %s v%d cannot be read: %w", row.FeatureID, row.Version, err)
		}
		out = append(out, currentSpec{SpecVersion: row, doc: doc})
	}
	return out, nil
}

// write runs fn on the project's current specs and saves everything it changed, or nothing.
func (s *Service) write(ctx context.Context, projectID string, fn func(*specWrite) error) error {
	if _, err := s.requireProject(ctx, projectID); err != nil {
		return err
	}
	pid := domain.ProjectID(projectID)
	now := s.now().UTC()
	err := s.store.MutateSpecs(ctx, pid, now, func(snap store.SpecSnapshot) (store.SpecChanges, error) {
		specs, err := parseSpecs(snap.Current)
		if err != nil {
			return store.SpecChanges{}, err
		}
		w := &specWrite{specs: specs, ids: snap.IDs, states: snap.States, now: now}
		w.changes.HighestReqs = map[string]int{}
		if err := fn(w); err != nil {
			return store.SpecChanges{}, err
		}
		return w.changes, nil
	})
	if err != nil {
		return err
	}
	s.publish(projectID)
	return nil
}

func (w *specWrite) find(featureID string) int {
	return slices.IndexFunc(w.specs, func(spec currentSpec) bool { return spec.FeatureID == featureID })
}

// add saves the first version of a feature whose id was never used before.
func (w *specWrite) add(relPath, content, summary, author string) (currentSpec, error) {
	doc, err := Parse(content)
	if err != nil {
		return currentSpec{}, parseErrToAPI(err)
	}
	if err := requireUnusedFeatureID(doc.ID, w.specs, w.ids.HighestFeatureNum); err != nil {
		return currentSpec{}, err
	}
	return w.insert(relPath, content, summary, author, doc)
}

// insert is add without the check on used ids, for specs that are moved in with the ids they already have.
func (w *specWrite) insert(relPath, content, summary, author string, doc *SpecDoc) (currentSpec, error) {
	if w.find(doc.ID) >= 0 {
		return currentSpec{}, apierr.New(apierr.KindConflict, "SPEC_ID_EXISTS", fmt.Sprintf("Feature %s already exists", doc.ID), nil)
	}
	relPath, err := requireFreePath(relPath, w.specs)
	if err != nil {
		return currentSpec{}, err
	}
	if summary == "" {
		summary = "Created"
	}
	spec := currentSpec{SpecVersion: store.SpecVersion{FeatureID: doc.ID, RelPath: relPath}, doc: doc}
	w.specs = append(w.specs, spec)
	return w.save(len(w.specs)-1, content, summary, author, doc), nil
}

// edit saves a new version of an existing feature, or nothing when the text is the same.
func (w *specWrite) edit(featureID, content, summary, author string) (currentSpec, error) {
	content = withFinalNewline(content)
	doc, err := Parse(content)
	if err != nil {
		return currentSpec{}, parseErrToAPI(err)
	}
	if doc.ID != featureID {
		return currentSpec{}, apierr.Invalid("SPEC_ID_IMMUTABLE", fmt.Sprintf("Cannot change feature id from %s to %s", featureID, doc.ID), nil)
	}
	i := w.find(featureID)
	if w.specs[i].Content == content {
		return w.specs[i], nil
	}
	if summary == "" {
		summary = "Edited"
	}
	before := w.specs[i].doc.Requirements
	saved := w.save(i, content, summary, author, doc)
	w.flagRechecks(featureID, before, doc.Requirements)
	return saved, nil
}

func (w *specWrite) save(i int, content, summary, author string, doc *SpecDoc) currentSpec {
	spec := &w.specs[i]
	spec.Version++
	spec.Content = content
	spec.Hash = sha256Hex([]byte(content))
	spec.Summary = summary
	spec.Author = author
	spec.doc = doc
	w.changes.Versions = append(w.changes.Versions, spec.SpecVersion)
	if n, ok := ParseFeatureID(doc.ID); ok {
		w.changes.HighestFeature = max(w.changes.HighestFeature, n)
	}
	for _, r := range doc.Requirements {
		if n, ok := ParseRequirementID(r.ID); ok {
			w.changes.HighestReqs[doc.ID] = max(w.changes.HighestReqs[doc.ID], n)
		}
	}
	return *spec
}

// flagRechecks marks checked requirements whose text changed, and every feature that needs this one.
func (w *specWrite) flagRechecks(featureID string, before, after []Requirement) {
	oldText := make(map[string]string, len(before))
	for _, r := range before {
		oldText[r.ID] = strings.TrimSpace(r.Text)
	}
	reasons := map[string]string{}
	changed := false
	for _, r := range after {
		text, had := oldText[r.ID]
		delete(oldText, r.ID)
		if had && text == strings.TrimSpace(r.Text) {
			continue
		}
		changed = true
		if had {
			reasons[r.ID] = "requirement text changed"
		}
	}
	for id := range oldText {
		changed = true
		reasons[id] = "requirement removed"
	}
	if !changed {
		return
	}
	for _, st := range w.states {
		if reason := reasons[st.RequirementID]; st.FeatureID == featureID && st.State == "checked" && reason != "" {
			st.State = "recheck"
			st.RecheckReason = reason
			st.UpdatedAt = w.now
			w.changes.States = append(w.changes.States, st)
		}
	}
	for _, spec := range w.specs {
		isNew := spec.CreatedAt.IsZero()
		if !isNew && slices.Contains(spec.doc.Needs, featureID) {
			w.changes.States = append(w.changes.States, store.SpecRequirementState{
				ProjectID:     spec.ProjectID,
				FeatureID:     spec.FeatureID,
				State:         "recheck",
				RecheckReason: featureID + " changed",
				UpdatedAt:     w.now,
			})
		}
	}
}

func requireUnusedFeatureID(featureID string, specs []currentSpec, highest int) error {
	n, ok := ParseFeatureID(featureID)
	if !ok || n > highest {
		return nil
	}
	if slices.ContainsFunc(specs, func(spec currentSpec) bool { return spec.FeatureID == featureID }) {
		return apierr.New(apierr.KindConflict, "SPEC_ID_EXISTS", fmt.Sprintf("Feature %s already exists", featureID), nil)
	}
	message := fmt.Sprintf("Feature id %s cannot be reused; next is %s", featureID, NextFeatureID(highest))
	if len(specs) == 0 {
		message += ". This project's specs are not imported yet; import them from the Specs tab first"
	}
	return apierr.New(apierr.KindConflict, "SPEC_ID_REUSED", message, nil)
}

// requireFreePath returns the clean form of a path that no feature uses yet.
func requireFreePath(relPath string, specs []currentSpec) (string, error) {
	area, slug, pathErr := ValidateFeaturePath(relPath)
	if pathErr != nil {
		return "", apierr.Invalid(string(pathErr.Code), pathErr.Message, nil)
	}
	relPath = FeatureFilePath(area, slug)
	for _, spec := range specs {
		if spec.RelPath == relPath {
			return "", apierr.New(apierr.KindConflict, "SPEC_PATH_TAKEN", fmt.Sprintf("%s already uses %q", spec.FeatureID, relPath), nil)
		}
	}
	return relPath, nil
}

var statusLine = regexp.MustCompile(`(?m)^status[ \t]*:.*$`)

// withStatus changes only the status line, so the rest of the text stays exactly as it was written.
func withStatus(content string, doc *SpecDoc, status Status) string {
	if at := statusLine.FindStringIndex(content); at != nil {
		changed := content[:at[0]] + "status: " + string(status) + content[at[1]:]
		if parsed, err := Parse(changed); err == nil && parsed.Status == status {
			return changed
		}
	}
	formatted := *doc
	formatted.Status = status
	return Format(&formatted)
}

func withFinalNewline(content string) string {
	if !strings.HasSuffix(content, "\n") {
		return content + "\n"
	}
	return content
}
