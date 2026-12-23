// Fork addition (Specs): feature specs of a project, kept with their history in the local database.
package specs

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// SpecEvent defines the SpecEvent type.
type SpecEvent struct {
	Kind      string `json:"kind"`
	ProjectID string `json:"projectId"`
}

// PendingPlanSpecVersion defines the PendingPlanSpecVersion type.
type PendingPlanSpecVersion struct {
	PlanID    string `json:"planId"`
	PlanTitle string `json:"planTitle"`
	Branch    string `json:"branch,omitempty"`
	Relation  string `json:"relation"`
	Status    string `json:"status,omitempty"`
}

// SpecTreeEntry defines the SpecTreeEntry type.
type SpecTreeEntry struct {
	FeatureID         string                       `json:"featureId"`
	Path              string                       `json:"path"`
	Area              string                       `json:"area"`
	Slug              string                       `json:"slug"`
	Title             string                       `json:"title"`
	Status            Status                       `json:"status"`
	Owner             string                       `json:"owner,omitempty"`
	PartOf            string                       `json:"partOf,omitempty"`
	Needs             []string                     `json:"needs"`
	Replaces          []string                     `json:"replaces"`
	Requirements      []Requirement                `json:"requirements"`
	RequirementStates []store.SpecRequirementState `json:"requirementStates,omitempty"`
	RecheckReason     string                       `json:"recheckReason,omitempty"`
	UnknownLinks      []string                     `json:"unknownLinks,omitempty"`
	LinkedPlans       []LinkedPlanSummary          `json:"linkedPlans,omitempty"`
	FileHash          string                       `json:"fileHash"`
	Version           int                          `json:"version"`
	UpdatedAt         time.Time                    `json:"updatedAt"`
	PendingIn         []PendingPlanSpecVersion     `json:"pendingIn,omitempty"`
}

// SpecTree is every feature spec of a project. ImportableFiles counts the spec files in the
// project folder that can be imported, and is only set while the project has no specs.
type SpecTree struct {
	ProjectID        string          `json:"projectId"`
	HighestFeatureID int             `json:"highestFeatureId"`
	ImportableFiles  int             `json:"importableFiles,omitempty"`
	Features         []SpecTreeEntry `json:"features"`
}

// SpecFileDetail defines the SpecFileDetail type.
type SpecFileDetail struct {
	Path     string      `json:"path"`
	Hash     string      `json:"hash"`
	Version  int         `json:"version"`
	Raw      string      `json:"raw"`
	Doc      *SpecDoc    `json:"doc,omitempty"`
	ParseErr *ParseError `json:"parseError,omitempty"`
}

// SpecVersionEntry is one saved version in a spec's history. An empty author means the user.
type SpecVersionEntry struct {
	Version   int       `json:"version"`
	Summary   string    `json:"summary"`
	Author    string    `json:"author,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

// SpecVersionContent defines the SpecVersionContent type.
type SpecVersionContent struct {
	Path    string   `json:"path"`
	Version int      `json:"version"`
	Raw     string   `json:"raw"`
	Doc     *SpecDoc `json:"doc,omitempty"`
}

// SpecDiffResult defines the SpecDiffResult type.
type SpecDiffResult struct {
	Path  string `json:"path"`
	From  int    `json:"from"`
	To    int    `json:"to"`
	Patch string `json:"patch"`
}

// CreateSpecInput defines the CreateSpecInput type.
type CreateSpecInput struct {
	Area         string        `json:"area"`
	Slug         string        `json:"slug,omitempty"`
	FeatureID    string        `json:"featureId,omitempty"`
	Title        string        `json:"title"`
	Status       Status        `json:"status,omitempty"`
	Owner        string        `json:"owner,omitempty"`
	PartOf       string        `json:"partOf,omitempty"`
	Needs        []string      `json:"needs,omitempty"`
	Replaces     []string      `json:"replaces,omitempty"`
	Why          string        `json:"why,omitempty"`
	Requirements []Requirement `json:"requirements,omitempty"`
	NotInFeature string        `json:"notInFeature,omitempty"`
	Raw          string        `json:"raw,omitempty"`
	Summary      string        `json:"summary,omitempty"`
}

// UpdateSpecInput defines the UpdateSpecInput type.
type UpdateSpecInput struct {
	Path         string `json:"path"`
	Content      string `json:"content"`
	ExpectedHash string `json:"expectedHash"`
	Summary      string `json:"summary,omitempty"`
}

// SpecWriteResult defines the SpecWriteResult type.
type SpecWriteResult struct {
	Path      string   `json:"path"`
	FeatureID string   `json:"featureId"`
	Hash      string   `json:"hash"`
	Version   int      `json:"version"`
	Doc       *SpecDoc `json:"doc"`
}

func parseErrToAPI(err error) error {
	var pe *ParseError
	if errors.As(err, &pe) {
		return apierr.Invalid(string(pe.Code), pe.Message, nil)
	}
	return apierr.Invalid("SPEC_INVALID", err.Error(), nil)
}

// Service defines the Service type.
type Service struct {
	store          *store.Store
	approvalSecret string
	now            func() time.Time

	mu             sync.Mutex
	subscribers    map[string]map[chan SpecEvent]struct{}
	notifyProposer ProposerNotifier
	codeChecks     *codeChecks
}

// ServiceOption defines the ServiceOption type.
type ServiceOption func(*Service)

// WithApprovalSecret handles WithApprovalSecret.
func WithApprovalSecret(secret string) ServiceOption {
	return func(s *Service) {
		s.approvalSecret = strings.TrimSpace(secret)
	}
}

// WithClock handles WithClock.
func WithClock(now func() time.Time) ServiceOption {
	return func(s *Service) {
		if now != nil {
			s.now = now
		}
	}
}

// NewService handles NewService.
func NewService(st *store.Store, opts ...ServiceOption) *Service {
	svc := &Service{
		store:       st,
		now:         func() time.Time { return time.Now().UTC() },
		subscribers: make(map[string]map[chan SpecEvent]struct{}),
	}
	for _, opt := range opts {
		if opt != nil {
			opt(svc)
		}
	}
	return svc
}

func defaultFeaturePath(area, slug, title string) string {
	areaSlug := "general"
	if strings.TrimSpace(area) != "" {
		areaSlug = Slugify(area)
	}
	if strings.TrimSpace(slug) == "" {
		slug = title
	}
	return FeatureFilePath(areaSlug, Slugify(slug))
}

// VerifyApprovalSecret implements the VerifyApprovalSecret operation.
func (s *Service) VerifyApprovalSecret(candidate string) bool {
	if s == nil || s.approvalSecret == "" || candidate == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(s.approvalSecret), []byte(candidate)) == 1
}

// Subscribe implements the Subscribe operation.
func (s *Service) Subscribe(projectID string) (<-chan SpecEvent, func()) {
	projectID = strings.TrimSpace(projectID)
	ch := make(chan SpecEvent, 16)
	s.mu.Lock()
	if s.subscribers[projectID] == nil {
		s.subscribers[projectID] = make(map[chan SpecEvent]struct{})
	}
	s.subscribers[projectID][ch] = struct{}{}
	s.mu.Unlock()

	unsub := func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if subs := s.subscribers[projectID]; subs != nil {
			delete(subs, ch)
			if len(subs) == 0 {
				delete(s.subscribers, projectID)
			}
		}
	}
	return ch, unsub
}

// Changed tells everyone who follows a project's specs to look again.
func (s *Service) Changed(projectID string) { s.publish(projectID) }

func (s *Service) publish(projectID string) {
	s.mu.Lock()
	subs := make([]chan SpecEvent, 0, len(s.subscribers[projectID]))
	for ch := range s.subscribers[projectID] {
		subs = append(subs, ch)
	}
	s.mu.Unlock()

	ev := SpecEvent{Kind: "changed", ProjectID: projectID}
	for _, ch := range subs {
		select {
		case ch <- ev:
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- ev:
			default:
			}
		}
	}
}

func (s *Service) requireProject(ctx context.Context, projectID string) (domain.ProjectRecord, error) {
	if s.store == nil {
		return domain.ProjectRecord{}, apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Spec store is unavailable", nil)
	}
	proj, found, err := s.store.GetProject(ctx, strings.TrimSpace(projectID))
	if err != nil {
		return domain.ProjectRecord{}, err
	}
	if !found {
		return domain.ProjectRecord{}, apierr.NotFound("SPEC_PROJECT_NOT_FOUND", fmt.Sprintf("Unknown project %q", projectID))
	}
	return proj, nil
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// GetTree implements the GetTree operation.
func (s *Service) GetTree(ctx context.Context, projectID string) (SpecTree, error) {
	proj, err := s.requireProject(ctx, projectID)
	if err != nil {
		return SpecTree{}, err
	}
	s.checkCodeSoon(ctx, projectID)
	pid := domain.ProjectID(projectID)
	specs, err := s.currentSpecs(ctx, pid)
	if err != nil {
		return SpecTree{}, err
	}
	ids, err := s.store.GetSpecIDs(ctx, pid)
	if err != nil {
		return SpecTree{}, err
	}
	states, err := s.store.ListSpecRequirementStatesByProject(ctx, pid)
	if err != nil {
		return SpecTree{}, err
	}
	rechecks, err := s.store.ListSpecFeatureRechecks(ctx, pid)
	if err != nil {
		return SpecTree{}, err
	}
	plans, err := s.store.ListStructuredPlans(ctx, pid)
	if err != nil {
		return SpecTree{}, err
	}

	statesByFeature := make(map[string][]store.SpecRequirementState)
	for _, st := range states {
		statesByFeature[st.FeatureID] = append(statesByFeature[st.FeatureID], st)
	}
	recheckByFeature := make(map[string]string, len(rechecks))
	for _, rc := range rechecks {
		recheckByFeature[rc.FeatureID] = rc.Reason
	}
	plansByFeature := linkedPlans(plans)
	pendingByFeature := s.pendingVersions(ctx, plans)
	known := make(map[string]bool, len(specs))
	for _, spec := range specs {
		known[spec.FeatureID] = true
	}

	tree := SpecTree{
		ProjectID:        projectID,
		HighestFeatureID: ids.HighestFeatureNum,
		Features:         make([]SpecTreeEntry, 0, len(specs)),
	}
	if len(specs) == 0 {
		if files, err := ReadSpecFiles(proj.Path); err == nil {
			tree.ImportableFiles = len(files)
		}
	}
	for _, spec := range specs {
		doc := spec.doc
		area, slug, pathErr := ValidateFeaturePath(spec.RelPath)
		if pathErr != nil {
			return SpecTree{}, pathErr
		}
		var unknownLinks []string
		for _, id := range slices.Concat([]string{doc.PartOf}, doc.Needs, doc.Replaces) {
			if id != "" && !known[id] {
				unknownLinks = append(unknownLinks, id)
			}
		}
		tree.Features = append(tree.Features, SpecTreeEntry{
			FeatureID:         spec.FeatureID,
			Path:              spec.RelPath,
			Area:              area,
			Slug:              slug,
			Title:             doc.Title,
			Status:            doc.Status,
			Owner:             doc.Owner,
			PartOf:            doc.PartOf,
			Needs:             doc.Needs,
			Replaces:          doc.Replaces,
			Requirements:      doc.Requirements,
			RequirementStates: statesByFeature[spec.FeatureID],
			RecheckReason:     recheckByFeature[spec.FeatureID],
			UnknownLinks:      unknownLinks,
			LinkedPlans:       plansByFeature[spec.FeatureID],
			FileHash:          spec.Hash,
			Version:           spec.Version,
			UpdatedAt:         spec.CreatedAt,
			PendingIn:         pendingByFeature[spec.FeatureID],
		})
	}
	return tree, nil
}

func linkedPlans(plans []domain.StructuredPlan) map[string][]LinkedPlanSummary {
	out := make(map[string][]LinkedPlanSummary)
	for _, p := range plans {
		done := 0
		for _, st := range p.Steps {
			if st.State == domain.StructuredStepChecked || st.State == domain.StructuredStepAccepted {
				done++
			}
		}
		for _, f := range p.Features {
			out[f.FeatureID] = append(out[f.FeatureID], LinkedPlanSummary{
				PlanID:   p.ID,
				Title:    p.Title,
				Relation: string(f.Relation),
				State:    string(p.State),
				Done:     done,
				Total:    len(p.Steps),
			})
		}
	}
	return out
}

func (s *Service) pendingVersions(ctx context.Context, plans []domain.StructuredPlan) map[string][]PendingPlanSpecVersion {
	out := make(map[string][]PendingPlanSpecVersion)
	for _, plan := range plans {
		if plan.State == domain.StructuredPlanFinished || plan.State == domain.StructuredPlanCancelled {
			continue
		}
		branch := ""
		if plan.CrewJobID != "" {
			if job, ok, err := s.store.GetCrewJob(ctx, plan.CrewJobID); err == nil && ok {
				branch = job.Branch
			}
		} else if plan.SessionID != "" {
			if sess, ok, err := s.store.GetSession(ctx, plan.SessionID); err == nil && ok {
				branch = sess.Metadata.Branch
			}
		}
		for _, f := range plan.Features {
			status := ""
			if parsed, err := Parse(f.Draft); err == nil {
				status = string(parsed.Status)
			}
			out[f.FeatureID] = append(out[f.FeatureID], PendingPlanSpecVersion{
				PlanID:    plan.ID,
				PlanTitle: plan.Title,
				Branch:    branch,
				Relation:  string(f.Relation),
				Status:    status,
			})
		}
	}
	return out
}

// GetFile implements the GetFile operation.
func (s *Service) GetFile(ctx context.Context, projectID, relPath string) (SpecFileDetail, error) {
	spec, err := s.specVersion(ctx, projectID, relPath, 0)
	if err != nil {
		return SpecFileDetail{}, err
	}
	detail := SpecFileDetail{Path: spec.RelPath, Hash: spec.Hash, Version: spec.Version, Raw: spec.Content}
	doc, parseErr := Parse(spec.Content)
	var pe *ParseError
	if errors.As(parseErr, &pe) {
		detail.ParseErr = pe
	} else {
		detail.Doc = doc
	}
	return detail, nil
}

// GetHistory implements the GetHistory operation.
func (s *Service) GetHistory(ctx context.Context, projectID, relPath string) ([]SpecVersionEntry, error) {
	if _, err := s.requireProject(ctx, projectID); err != nil {
		return nil, err
	}
	versions, err := s.store.ListSpecVersions(ctx, domain.ProjectID(projectID), relPath)
	if err != nil {
		return nil, err
	}
	out := make([]SpecVersionEntry, 0, len(versions))
	for _, v := range versions {
		out = append(out, SpecVersionEntry{Version: v.Version, Summary: v.Summary, Author: v.Author, CreatedAt: v.CreatedAt})
	}
	return out, nil
}

// GetVersion returns one version of a spec; version 0 is the current one.
func (s *Service) GetVersion(ctx context.Context, projectID, relPath string, version int) (SpecVersionContent, error) {
	spec, err := s.specVersion(ctx, projectID, relPath, version)
	if err != nil {
		return SpecVersionContent{}, err
	}
	doc, _ := Parse(spec.Content)
	return SpecVersionContent{Path: spec.RelPath, Version: spec.Version, Raw: spec.Content, Doc: doc}, nil
}

// GetDiff compares two versions of a spec. A from of 0 is an empty text, a to of 0 the current version.
func (s *Service) GetDiff(ctx context.Context, projectID, relPath string, from, to int) (SpecDiffResult, error) {
	newer, err := s.specVersion(ctx, projectID, relPath, to)
	if err != nil {
		return SpecDiffResult{}, err
	}
	older := ""
	if from != 0 {
		spec, err := s.specVersion(ctx, projectID, relPath, from)
		if err != nil {
			return SpecDiffResult{}, err
		}
		older = spec.Content
	}
	return SpecDiffResult{
		Path:  newer.RelPath,
		From:  from,
		To:    newer.Version,
		Patch: buildUnifiedPatch(ctx, newer.RelPath, older, newer.Content),
	}, nil
}

func (s *Service) specVersion(ctx context.Context, projectID, relPath string, version int) (store.SpecVersion, error) {
	if _, err := s.requireProject(ctx, projectID); err != nil {
		return store.SpecVersion{}, err
	}
	spec, found, err := s.store.GetSpecVersion(ctx, domain.ProjectID(projectID), relPath, version)
	if err != nil {
		return store.SpecVersion{}, err
	}
	if !found && version != 0 {
		return store.SpecVersion{}, apierr.NotFound("SPEC_VERSION_NOT_FOUND", fmt.Sprintf("Version %d of %q not found", version, relPath))
	}
	if !found {
		return store.SpecVersion{}, apierr.NotFound("SPEC_NOT_FOUND", fmt.Sprintf("Spec %q not found", relPath))
	}
	return spec, nil
}

// CreateFeature implements the CreateFeature operation.
func (s *Service) CreateFeature(ctx context.Context, projectID string, input CreateSpecInput, secret string) (SpecWriteResult, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecWriteResult{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can create a spec", nil)
	}
	return s.saveOne(ctx, projectID, func(w *specWrite) (currentSpec, error) {
		content := withFinalNewline(input.Raw)
		if strings.TrimSpace(input.Raw) == "" {
			fid := strings.TrimSpace(input.FeatureID)
			if fid == "" || strings.EqualFold(fid, "new") {
				fid = NextFeatureID(w.ids.HighestFeatureNum)
			}
			status := input.Status
			if status == "" {
				status = StatusIdea
			}
			content = Format(&SpecDoc{
				ID:           fid,
				Title:        strings.TrimSpace(input.Title),
				Status:       status,
				Owner:        strings.TrimSpace(input.Owner),
				PartOf:       strings.TrimSpace(input.PartOf),
				Needs:        input.Needs,
				Replaces:     input.Replaces,
				Why:          strings.TrimSpace(input.Why),
				Requirements: input.Requirements,
				NotInFeature: strings.TrimSpace(input.NotInFeature),
			})
		}
		doc, err := Parse(content)
		if err != nil {
			return currentSpec{}, parseErrToAPI(err)
		}
		return w.add(defaultFeaturePath(input.Area, input.Slug, doc.Title), content, strings.TrimSpace(input.Summary), "")
	})
}

// UpdateFeature implements the UpdateFeature operation.
func (s *Service) UpdateFeature(ctx context.Context, projectID string, input UpdateSpecInput, secret string) (SpecWriteResult, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecWriteResult{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can edit a spec", nil)
	}
	return s.saveOne(ctx, projectID, func(w *specWrite) (currentSpec, error) {
		relPath := strings.TrimSpace(input.Path)
		i := slices.IndexFunc(w.specs, func(spec currentSpec) bool { return spec.RelPath == relPath })
		if i < 0 {
			return currentSpec{}, apierr.NotFound("SPEC_NOT_FOUND", fmt.Sprintf("Spec %q not found", relPath))
		}
		current := w.specs[i]
		if expected := strings.TrimSpace(input.ExpectedHash); expected != "" && expected != current.Hash {
			return currentSpec{}, apierr.New(apierr.KindConflict, "SPEC_STALE", "Spec changed since it was last read", map[string]any{
				"currentHash": current.Hash,
			})
		}
		return w.edit(current.FeatureID, input.Content, strings.TrimSpace(input.Summary), "")
	})
}

func (s *Service) saveOne(ctx context.Context, projectID string, fn func(*specWrite) (currentSpec, error)) (SpecWriteResult, error) {
	var saved currentSpec
	err := s.write(ctx, projectID, func(w *specWrite) (err error) {
		saved, err = fn(w)
		return err
	})
	if err != nil {
		return SpecWriteResult{}, err
	}
	return SpecWriteResult{Path: saved.RelPath, FeatureID: saved.FeatureID, Hash: saved.Hash, Version: saved.Version, Doc: saved.doc}, nil
}
