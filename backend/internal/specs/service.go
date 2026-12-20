// Fork addition (Specs): project-level spec service, watcher, indexer, git history/diffs, and commit-on-write.
package specs

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/gitexec"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
	"github.com/aoagents/agent-orchestrator/backend/internal/workspacewatch"
)

// SpecIndexEntry is an in-memory snapshot of one parsed feature spec on disk.
type SpecIndexEntry struct {
	ProjectID    domain.ProjectID
	FeatureID    string
	RelPath      string
	Area         string
	Slug         string
	Title        string
	Status       string
	Owner        string
	PartOf       string
	Needs        []string
	Replaces     []string
	Requirements []SpecIndexRequirement
	FileHash     string
	LastCommit   string
	LastCommitAt *time.Time
	Dirty        bool
	UpdatedAt    time.Time
}

// SpecIndexRequirement holds one parsed requirement inside SpecIndexEntry.
type SpecIndexRequirement struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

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
	LastCommit        string                       `json:"lastCommit,omitempty"`
	LastCommitAt      *time.Time                   `json:"lastCommitAt,omitempty"`
	Dirty             bool                         `json:"dirty"`
	PendingIn         []PendingPlanSpecVersion     `json:"pendingIn,omitempty"`
}

// SpecTree defines the SpecTree type.
type SpecTree struct {
	ProjectID        string          `json:"projectId"`
	Branch           string          `json:"branch,omitempty"`
	HeadShortSHA     string          `json:"headShortSha,omitempty"`
	DirtyCount       int             `json:"dirtyCount"`
	HighestFeatureID int             `json:"highestFeatureId"`
	Features         []SpecTreeEntry `json:"features"`
}

// SpecFileDetail defines the SpecFileDetail type.
type SpecFileDetail struct {
	Path      string                   `json:"path"`
	Hash      string                   `json:"hash"`
	Dirty     bool                     `json:"dirty"`
	Raw       string                   `json:"raw"`
	Doc       *SpecDoc                 `json:"doc,omitempty"`
	ParseErr  *ParseError              `json:"parseError,omitempty"`
	PendingIn []PendingPlanSpecVersion `json:"pendingIn,omitempty"`
}

// SpecVersionEntry defines the SpecVersionEntry type.
type SpecVersionEntry struct {
	Version   int       `json:"version"`
	SHA       string    `json:"sha"`
	ShortSHA  string    `json:"shortSha"`
	Subject   string    `json:"subject"`
	Author    string    `json:"author"`
	Timestamp time.Time `json:"timestamp"`
}

// SpecVersionContent defines the SpecVersionContent type.
type SpecVersionContent struct {
	Path string   `json:"path"`
	SHA  string   `json:"sha"`
	Raw  string   `json:"raw"`
	Doc  *SpecDoc `json:"doc,omitempty"`
}

// SpecDiffResult defines the SpecDiffResult type.
type SpecDiffResult struct {
	Path  string `json:"path"`
	From  string `json:"from"`
	To    string `json:"to"`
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
	CommitSHA string   `json:"commitSha"`
	Doc       *SpecDoc `json:"doc"`
}

type cachedFileScan struct {
	modUnixNano  int64
	size         int64
	hash         string
	doc          *SpecDoc
	headSHA      string
	lastCommit   string
	lastCommitAt *time.Time
}

func parseErrToAPI(err error) error {
	var pe *ParseError
	if errors.As(err, &pe) {
		return apierr.Invalid(string(pe.Code), pe.Message, nil)
	}
	return apierr.Invalid("SPEC_INVALID", err.Error(), nil)
}

type projectWatcher struct {
	cancel context.CancelFunc
	done   chan struct{}
}

// Service defines the Service type.
type Service struct {
	store          *store.Store
	approvalSecret string
	now            func() time.Time
	debounce       time.Duration

	mu             sync.Mutex
	scanCache      map[string]cachedFileScan
	indexByProject map[domain.ProjectID][]SpecIndexEntry
	worktreeMu     map[string]*sync.Mutex
	watchers       map[string]*projectWatcher
	subscribers    map[string]map[chan SpecEvent]struct{}
	onIndexed      func(ctx context.Context, projectID domain.ProjectID, prev, next []SpecIndexEntry)
	notifyProposer ProposerNotifier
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

// WithDebounce handles WithDebounce.
func WithDebounce(d time.Duration) ServiceOption {
	return func(s *Service) {
		if d > 0 {
			s.debounce = d
		}
	}
}

// NewService handles NewService.
func NewService(st *store.Store, opts ...ServiceOption) *Service {
	svc := &Service{
		store:          st,
		now:            func() time.Time { return time.Now().UTC() },
		debounce:       250 * time.Millisecond,
		scanCache:      make(map[string]cachedFileScan),
		indexByProject: make(map[domain.ProjectID][]SpecIndexEntry),
		worktreeMu:     make(map[string]*sync.Mutex),
		watchers:       make(map[string]*projectWatcher),
		subscribers:    make(map[string]map[chan SpecEvent]struct{}),
	}
	for _, opt := range opts {
		if opt != nil {
			opt(svc)
		}
	}
	svc.onIndexed = svc.HandleIndexDiff
	return svc
}

// SetOnIndexed implements the SetOnIndexed operation.
func (s *Service) SetOnIndexed(fn func(ctx context.Context, projectID domain.ProjectID, prev, next []SpecIndexEntry)) {
	s.mu.Lock()
	s.onIndexed = fn
	s.mu.Unlock()
}

func (s *Service) lockWorktree(dir string) func() {
	key := filepath.Clean(dir)
	s.mu.Lock()
	m, ok := s.worktreeMu[key]
	if !ok {
		m = &sync.Mutex{}
		s.worktreeMu[key] = m
	}
	s.mu.Unlock()
	m.Lock()
	return m.Unlock
}

func (s *Service) listIndex(ctx context.Context, pid domain.ProjectID) ([]SpecIndexEntry, error) {
	s.mu.Lock()
	cached, ok := s.indexByProject[pid]
	if ok {
		cp := make([]SpecIndexEntry, len(cached))
		copy(cp, cached)
		s.mu.Unlock()
		return cp, nil
	}
	s.mu.Unlock()
	return s.ReindexProject(ctx, string(pid))
}

func (s *Service) getIndexByFeature(ctx context.Context, pid domain.ProjectID, featureID string) (SpecIndexEntry, bool, error) {
	entries, err := s.listIndex(ctx, pid)
	if err != nil {
		return SpecIndexEntry{}, false, err
	}
	for _, e := range entries {
		if e.FeatureID == featureID {
			return e, true, nil
		}
	}
	return SpecIndexEntry{}, false, nil
}

func resolveContainedPath(root, relPath string) (string, error) {
	if _, _, pathErr := ValidateFeaturePath(relPath); pathErr != nil {
		return "", apierr.Invalid(string(pathErr.Code), pathErr.Message, nil)
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", fmt.Errorf("resolve project root: %w", err)
	}
	absPath := filepath.Join(realRoot, filepath.FromSlash(relPath))

	// Check deepest existing ancestor does not escape realRoot through symlinks.
	probe := absPath
	for {
		fi, statErr := os.Lstat(probe)
		if statErr == nil {
			if fi.Mode()&os.ModeSymlink != 0 {
				return "", apierr.Invalid(string(ErrPathInvalid), "spec path must not traverse symlinks", nil)
			}
			resolved, evalErr := filepath.EvalSymlinks(probe)
			if evalErr != nil {
				return "", apierr.Invalid(string(ErrPathInvalid), "spec path cannot be resolved safely", nil)
			}
			if resolved != realRoot && !strings.HasPrefix(resolved, realRoot+string(filepath.Separator)) {
				return "", apierr.Invalid(string(ErrPathInvalid), "spec path escapes project root", nil)
			}
			break
		}
		if !os.IsNotExist(statErr) {
			return "", statErr
		}
		parent := filepath.Dir(probe)
		if parent == probe {
			break
		}
		probe = parent
	}
	return absPath, nil
}

// Close implements the Close operation.
func (s *Service) Close() {
	s.mu.Lock()
	watchers := make([]*projectWatcher, 0, len(s.watchers))
	for _, w := range s.watchers {
		watchers = append(watchers, w)
	}
	s.watchers = make(map[string]*projectWatcher)
	s.mu.Unlock()

	for _, w := range watchers {
		w.cancel()
		<-w.done
	}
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

	if projectID != "" {
		s.ensureWatcher(projectID)
	}

	unsub := func() {
		var toStop *projectWatcher
		s.mu.Lock()
		if subs := s.subscribers[projectID]; subs != nil {
			delete(subs, ch)
			if len(subs) == 0 {
				delete(s.subscribers, projectID)
				if w, ok := s.watchers[projectID]; ok {
					toStop = w
					delete(s.watchers, projectID)
				}
			}
		}
		s.mu.Unlock()
		if toStop != nil {
			toStop.cancel()
			<-toStop.done
		}
	}
	return ch, unsub
}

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

func (s *Service) resolveProjectRoot(ctx context.Context, projectID string) (string, error) {
	if s.store == nil {
		return "", apierr.New(apierr.KindUnavailable, "STORE_UNAVAILABLE", "Spec store is unavailable", nil)
	}
	proj, found, err := s.store.GetProject(ctx, strings.TrimSpace(projectID))
	if err != nil {
		return "", err
	}
	if !found || strings.TrimSpace(proj.Path) == "" {
		return "", apierr.NotFound("SPEC_PROJECT_NOT_FOUND", fmt.Sprintf("Unknown project %q", projectID))
	}
	return proj.Path, nil
}

func (s *Service) ensureWatcher(projectID string) {
	s.mu.Lock()
	if _, exists := s.watchers[projectID]; exists {
		s.mu.Unlock()
		return
	}
	wctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	s.watchers[projectID] = &projectWatcher{cancel: cancel, done: done}
	s.mu.Unlock()

	root, err := s.resolveProjectRoot(wctx, projectID)
	if err != nil {
		close(done)
		return
	}
	skip := func(rel string) bool {
		rel = filepath.ToSlash(strings.TrimPrefix(rel, "./"))
		if rel == "" || rel == "." {
			return false
		}
		return rel != "specs" && !strings.HasPrefix(rel, "specs/")
	}
	signals, err := workspacewatch.WatchSkipping(wctx, root, skip)
	if err != nil {
		close(done)
		return
	}

	go func() {
		defer close(done)

		var timer *time.Timer
		var timerCh <-chan time.Time
		for {
			select {
			case <-wctx.Done():
				if timer != nil {
					timer.Stop()
				}
				return
			case _, ok := <-signals:
				if !ok {
					return
				}
				if timer == nil {
					timer = time.NewTimer(s.debounce)
					timerCh = timer.C
				} else {
					if !timer.Stop() {
						select {
						case <-timer.C:
						default:
						}
					}
					timer.Reset(s.debounce)
				}
			case <-timerCh:
				timer = nil
				timerCh = nil
				if _, err := s.ReindexProject(wctx, projectID); err == nil {
					s.publish(projectID)
				}
			}
		}
	}()
}

// ReindexProject implements the ReindexProject operation.
func (s *Service) ReindexProject(ctx context.Context, projectID string) ([]SpecIndexEntry, error) {
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return nil, err
	}
	pid := domain.ProjectID(projectID)
	s.mu.Lock()
	prevEntries := make([]SpecIndexEntry, len(s.indexByProject[pid]))
	copy(prevEntries, s.indexByProject[pid])
	s.mu.Unlock()

	dirtyMap, _ := gitexec.StatusPorcelainPaths(ctx, root, "specs")
	specsHeadSHA, _ := gitexec.PathHeadShortSHA(ctx, root, "specs")
	featuresRoot := filepath.Join(root, "specs", "features")
	entries := []SpecIndexEntry{}
	highestFeature := 0
	highestReqs := map[string]int{}
	now := s.now().UTC()

	if info, err := os.Stat(featuresRoot); err == nil && info.IsDir() {
		_ = filepath.WalkDir(featuresRoot, func(absPath string, d fs.DirEntry, walkErr error) error {
			if walkErr != nil || d.IsDir() || !strings.HasSuffix(d.Name(), ".md") {
				return nil //nolint:nilerr // skip unreadable or non-markdown entries
			}
			relOS, relErr := filepath.Rel(root, absPath)
			if relErr != nil {
				return nil //nolint:nilerr // skip entries outside root
			}
			rel := filepath.ToSlash(relOS)
			area, slug, pathErr := ValidateFeaturePath(rel)
			if pathErr != nil {
				return nil //nolint:nilerr // skip non-feature markdown files
			}
			safeAbs, safeErr := resolveContainedPath(root, rel)
			if safeErr != nil {
				return nil //nolint:nilerr // skip symlink escapes
			}
			fi, infoErr := d.Info()
			if infoErr != nil {
				return nil //nolint:nilerr // skip disappearing files during scan
			}

			doc, hash, lastCommit, lastCommitAt, readErr := s.readAndParseCached(ctx, root, rel, safeAbs, specsHeadSHA, fi.ModTime().UnixNano(), fi.Size())
			if readErr != nil || doc == nil {
				return nil //nolint:nilerr // keep indexing other valid spec files
			}

			if n, ok := ParseFeatureID(doc.ID); ok && n > highestFeature {
				highestFeature = n
			}
			reqs := make([]SpecIndexRequirement, 0, len(doc.Requirements))
			for _, r := range doc.Requirements {
				reqs = append(reqs, SpecIndexRequirement{ID: r.ID, Text: r.Text})
				if rn, ok := ParseRequirementID(r.ID); ok && rn > highestReqs[doc.ID] {
					highestReqs[doc.ID] = rn
				}
			}

			_, isDirty := dirtyMap[rel]
			entries = append(entries, SpecIndexEntry{
				ProjectID:    pid,
				FeatureID:    doc.ID,
				RelPath:      rel,
				Area:         area,
				Slug:         slug,
				Title:        doc.Title,
				Status:       string(doc.Status),
				Owner:        doc.Owner,
				PartOf:       doc.PartOf,
				Needs:        doc.Needs,
				Replaces:     doc.Replaces,
				Requirements: reqs,
				FileHash:     hash,
				LastCommit:   lastCommit,
				LastCommitAt: lastCommitAt,
				Dirty:        isDirty,
				UpdatedAt:    now,
			})
			return nil
		})
	}

	slices.SortFunc(entries, func(a, b SpecIndexEntry) int {
		return strings.Compare(a.RelPath, b.RelPath)
	})

	if err := s.store.UpdateSpecIDs(ctx, pid, highestFeature, highestReqs, now); err != nil {
		return nil, err
	}

	s.mu.Lock()
	cp := make([]SpecIndexEntry, len(entries))
	copy(cp, entries)
	s.indexByProject[pid] = cp
	cb := s.onIndexed
	s.mu.Unlock()
	if cb != nil {
		cb(ctx, pid, prevEntries, entries)
	}

	return entries, nil
}

func (s *Service) readAndParseCached(
	ctx context.Context,
	root, rel, absPath, headSHA string,
	modUnixNano, size int64,
) (*SpecDoc, string, string, *time.Time, error) {
	s.mu.Lock()
	cached, ok := s.scanCache[absPath]
	s.mu.Unlock()
	if ok && cached.modUnixNano == modUnixNano && cached.size == size && cached.doc != nil && cached.headSHA == headSHA {
		return cached.doc, cached.hash, cached.lastCommit, cached.lastCommitAt, nil
	}

	raw, err := os.ReadFile(absPath)
	if err != nil {
		return nil, "", "", nil, err
	}
	hash := sha256Hex(raw)
	doc, err := Parse(string(raw))
	if err != nil {
		return nil, hash, "", nil, err
	}

	var lastCommit string
	var lastCommitAt *time.Time
	if commits, logErr := gitexec.LogFile(ctx, root, rel, 1); logErr == nil && len(commits) > 0 {
		lastCommit = commits[0].ShortSHA
		ts := commits[0].Timestamp
		lastCommitAt = &ts
	}

	s.mu.Lock()
	s.scanCache[absPath] = cachedFileScan{
		modUnixNano:  modUnixNano,
		size:         size,
		hash:         hash,
		doc:          doc,
		headSHA:      headSHA,
		lastCommit:   lastCommit,
		lastCommitAt: lastCommitAt,
	}
	s.mu.Unlock()
	return doc, hash, lastCommit, lastCommitAt, nil
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// GetTree implements the GetTree operation.
func (s *Service) GetTree(ctx context.Context, projectID string) (SpecTree, error) {
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return SpecTree{}, err
	}

	entries, err := s.ReindexProject(ctx, projectID)
	if err != nil {
		return SpecTree{}, err
	}
	ids, err := s.store.GetSpecIDs(ctx, domain.ProjectID(projectID))
	if err != nil {
		return SpecTree{}, err
	}

	branch, _ := gitexec.CurrentBranch(ctx, root)
	headSHA, _ := gitexec.HeadShortSHA(ctx, root)
	pid := domain.ProjectID(projectID)
	pendingByFeature := s.collectPendingVersions(ctx, pid, root, branch)

	knownIDs := make(map[string]bool, len(entries))
	for _, e := range entries {
		knownIDs[e.FeatureID] = true
	}
	reqStatesByFeature := make(map[string][]store.SpecRequirementState)
	if allStates, err := s.store.ListSpecRequirementStatesByProject(ctx, pid); err == nil {
		for _, rs := range allStates {
			reqStatesByFeature[rs.FeatureID] = append(reqStatesByFeature[rs.FeatureID], rs)
		}
	}
	recheckByFeature := make(map[string]string)
	if rechecks, err := s.store.ListSpecFeatureRechecks(ctx, pid); err == nil {
		for _, rc := range rechecks {
			recheckByFeature[rc.FeatureID] = rc.Reason
		}
	}
	plansByFeature := make(map[string][]LinkedPlanSummary)
	if allPlans, err := s.store.ListStructuredPlans(ctx, pid); err == nil {
		for _, p := range allPlans {
			done := 0
			for _, st := range p.Steps {
				if st.State == domain.StructuredStepChecked || st.State == domain.StructuredStepAccepted {
					done++
				}
			}
			for _, f := range p.Features {
				plansByFeature[f.FeatureID] = append(plansByFeature[f.FeatureID], LinkedPlanSummary{
					PlanID:   p.ID,
					Title:    p.Title,
					Relation: string(f.Relation),
					State:    string(p.State),
					Done:     done,
					Total:    len(p.Steps),
				})
			}
		}
	}

	dirtyCount := 0
	features := make([]SpecTreeEntry, 0, len(entries))
	for _, e := range entries {
		if e.Dirty {
			dirtyCount++
		}
		reqs := make([]Requirement, 0, len(e.Requirements))
		for _, r := range e.Requirements {
			reqs = append(reqs, Requirement{ID: r.ID, Text: r.Text})
		}
		var unknownLinks []string
		if e.PartOf != "" && !knownIDs[e.PartOf] {
			unknownLinks = append(unknownLinks, e.PartOf)
		}
		for _, id := range e.Needs {
			if !knownIDs[id] {
				unknownLinks = append(unknownLinks, id)
			}
		}
		for _, id := range e.Replaces {
			if !knownIDs[id] {
				unknownLinks = append(unknownLinks, id)
			}
		}
		features = append(features, SpecTreeEntry{
			FeatureID:         e.FeatureID,
			Path:              e.RelPath,
			Area:              e.Area,
			Slug:              e.Slug,
			Title:             e.Title,
			Status:            Status(e.Status),
			Owner:             e.Owner,
			PartOf:            e.PartOf,
			Needs:             e.Needs,
			Replaces:          e.Replaces,
			Requirements:      reqs,
			RequirementStates: reqStatesByFeature[e.FeatureID],
			RecheckReason:     recheckByFeature[e.FeatureID],
			UnknownLinks:      unknownLinks,
			LinkedPlans:       plansByFeature[e.FeatureID],
			FileHash:          e.FileHash,
			LastCommit:        e.LastCommit,
			LastCommitAt:      e.LastCommitAt,
			Dirty:             e.Dirty,
			PendingIn:         pendingByFeature[e.FeatureID],
		})
	}

	return SpecTree{
		ProjectID:        projectID,
		Branch:           branch,
		HeadShortSHA:     headSHA,
		DirtyCount:       dirtyCount,
		HighestFeatureID: ids.HighestFeatureNum,
		Features:         features,
	}, nil
}

func (s *Service) collectPendingVersions(ctx context.Context, projectID domain.ProjectID, root, currentBranch string) map[string][]PendingPlanSpecVersion {
	out := make(map[string][]PendingPlanSpecVersion)
	plans, err := s.store.ListStructuredPlans(ctx, projectID)
	if err != nil {
		return out
	}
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
			if strings.TrimSpace(f.Draft) != "" {
				if parsed, err := Parse(f.Draft); err == nil {
					status = string(parsed.Status)
				}
			} else if branch != "" && branch != currentBranch && f.Path != "" {
				if raw, err := gitexec.ShowFile(ctx, root, branch, f.Path); err == nil {
					if parsed, err := Parse(raw); err == nil {
						status = string(parsed.Status)
					}
				}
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
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return SpecFileDetail{}, err
	}
	absPath, err := resolveContainedPath(root, relPath)
	if err != nil {
		return SpecFileDetail{}, err
	}
	rawBytes, err := os.ReadFile(absPath)
	if err != nil {
		if os.IsNotExist(err) {
			return SpecFileDetail{}, apierr.NotFound("SPEC_FILE_NOT_FOUND", fmt.Sprintf("Spec file %q not found", relPath))
		}
		return SpecFileDetail{}, err
	}
	dirtyMap, _ := gitexec.StatusPorcelainPaths(ctx, root, relPath)
	_, isDirty := dirtyMap[relPath]
	detail := SpecFileDetail{
		Path:  relPath,
		Hash:  sha256Hex(rawBytes),
		Dirty: isDirty,
		Raw:   string(rawBytes),
	}
	doc, parseErr := Parse(string(rawBytes))
	if parseErr != nil {
		var pe *ParseError
		if errors.As(parseErr, &pe) {
			detail.ParseErr = pe
		}
	} else {
		detail.Doc = doc
		branch, _ := gitexec.CurrentBranch(ctx, root)
		pending := s.collectPendingVersions(ctx, domain.ProjectID(projectID), root, branch)
		detail.PendingIn = pending[doc.ID]
	}
	return detail, nil
}

// GetHistory implements the GetHistory operation.
func (s *Service) GetHistory(ctx context.Context, projectID, relPath string) ([]SpecVersionEntry, error) {
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return nil, err
	}
	if _, _, pathErr := ValidateFeaturePath(relPath); pathErr != nil {
		return nil, apierr.Invalid(string(pathErr.Code), pathErr.Message, nil)
	}
	commits, logErr := gitexec.LogFile(ctx, root, relPath, 100)
	if logErr != nil {
		return []SpecVersionEntry{}, nil //nolint:nilerr // untracked or brand-new repo has empty history
	}
	total := len(commits)
	out := make([]SpecVersionEntry, 0, total)
	for idx, c := range commits {
		out = append(out, SpecVersionEntry{
			Version:   total - idx,
			SHA:       c.SHA,
			ShortSHA:  c.ShortSHA,
			Subject:   c.Subject,
			Author:    c.Author,
			Timestamp: c.Timestamp,
		})
	}
	return out, nil
}

// GetVersion implements the GetVersion operation.
func (s *Service) GetVersion(ctx context.Context, projectID, relPath, sha string) (SpecVersionContent, error) {
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return SpecVersionContent{}, err
	}
	if _, _, pathErr := ValidateFeaturePath(relPath); pathErr != nil {
		return SpecVersionContent{}, apierr.Invalid(string(pathErr.Code), pathErr.Message, nil)
	}
	sha = strings.TrimSpace(sha)
	if sha == "" {
		return SpecVersionContent{}, apierr.Invalid("SPEC_SHA_REQUIRED", "sha is required", nil)
	}
	raw, err := gitexec.ShowFile(ctx, root, sha, relPath)
	if err != nil {
		return SpecVersionContent{}, apierr.NotFound("SPEC_VERSION_NOT_FOUND", fmt.Sprintf("Version %q of %q not found", sha, relPath))
	}
	doc, _ := Parse(raw)
	return SpecVersionContent{
		Path: relPath,
		SHA:  sha,
		Raw:  raw,
		Doc:  doc,
	}, nil
}

// GetDiff implements the GetDiff operation.
func (s *Service) GetDiff(ctx context.Context, projectID, relPath, fromSHA, toSHA string) (SpecDiffResult, error) {
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return SpecDiffResult{}, err
	}
	if _, _, pathErr := ValidateFeaturePath(relPath); pathErr != nil {
		return SpecDiffResult{}, apierr.Invalid(string(pathErr.Code), pathErr.Message, nil)
	}
	patch, err := gitexec.DiffFile(ctx, root, fromSHA, toSHA, relPath)
	if err != nil {
		return SpecDiffResult{}, apierr.Invalid("SPEC_DIFF_FAILED", err.Error(), nil)
	}
	return SpecDiffResult{
		Path:  relPath,
		From:  fromSHA,
		To:    toSHA,
		Patch: patch,
	}, nil
}

// CreateFeature implements the CreateFeature operation.
func (s *Service) CreateFeature(ctx context.Context, projectID string, input CreateSpecInput, secret string) (SpecWriteResult, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecWriteResult{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can create a spec", nil)
	}
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return SpecWriteResult{}, err
	}

	unlock := s.lockWorktree(root)
	defer unlock()

	if _, err := s.ReindexProject(ctx, projectID); err != nil {
		return SpecWriteResult{}, err
	}
	ids, err := s.store.GetSpecIDs(ctx, domain.ProjectID(projectID))
	if err != nil {
		return SpecWriteResult{}, err
	}

	area := Slugify(input.Area)
	if strings.TrimSpace(input.Area) == "" {
		area = "general"
	}

	var doc *SpecDoc
	var content string
	if strings.TrimSpace(input.Raw) != "" {
		parsed, err := Parse(input.Raw)
		if err != nil {
			return SpecWriteResult{}, parseErrToAPI(err)
		}
		doc = parsed
		content = input.Raw
		if !strings.HasSuffix(content, "\n") {
			content += "\n"
		}
	} else {
		fid := strings.TrimSpace(input.FeatureID)
		if fid == "" || strings.EqualFold(fid, "new") {
			fid = NextFeatureID(ids.HighestFeatureNum)
		}
		status := input.Status
		if status == "" {
			status = StatusIdea
		}
		doc = &SpecDoc{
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
		}
		content = Format(doc)
		parsed, err := Parse(content)
		if err != nil {
			return SpecWriteResult{}, parseErrToAPI(err)
		}
		doc = parsed
	}

	if num, ok := ParseFeatureID(doc.ID); ok && num <= ids.HighestFeatureNum {
		if _, exists, _ := s.getIndexByFeature(ctx, domain.ProjectID(projectID), doc.ID); exists {
			return SpecWriteResult{}, apierr.New(apierr.KindConflict, "SPEC_ID_EXISTS", fmt.Sprintf("Feature %s already exists", doc.ID), nil)
		}
		return SpecWriteResult{}, apierr.New(apierr.KindConflict, "SPEC_ID_REUSED", fmt.Sprintf("Feature id %s cannot be reused; next is %s", doc.ID, NextFeatureID(ids.HighestFeatureNum)), nil)
	}

	slug := Slugify(input.Slug)
	if strings.TrimSpace(input.Slug) == "" {
		slug = Slugify(doc.Title)
	}
	relPath := FeatureFilePath(area, slug)
	absPath, err := resolveContainedPath(root, relPath)
	if err != nil {
		return SpecWriteResult{}, err
	}
	if _, err := os.Stat(absPath); err == nil {
		return SpecWriteResult{}, apierr.New(apierr.KindConflict, "SPEC_FILE_EXISTS", fmt.Sprintf("Spec file %q already exists", relPath), nil)
	}
	dirty, statusErr := gitexec.StatusPorcelainPaths(ctx, root, relPath)
	if statusErr != nil {
		return SpecWriteResult{}, statusErr
	}
	if len(dirty) > 0 {
		return SpecWriteResult{}, apierr.New(apierr.KindConflict, "SPEC_FILE_DIRTY", fmt.Sprintf("Spec file %q has uncommitted changes", relPath), nil)
	}

	if err := os.MkdirAll(filepath.Dir(absPath), 0o750); err != nil {
		return SpecWriteResult{}, err
	}
	if err := os.WriteFile(absPath, []byte(content), 0o600); err != nil {
		return SpecWriteResult{}, err
	}

	summary := strings.TrimSpace(input.Summary)
	if summary == "" {
		summary = doc.Title
	}
	commitMsg := fmt.Sprintf("spec: %s v1, %s", doc.ID, summary)
	sha, err := gitexec.CommitPaths(ctx, root, commitMsg, []string{relPath})
	if err != nil {
		return SpecWriteResult{}, err
	}

	_, _ = s.ReindexProject(ctx, projectID)
	s.publish(projectID)

	return SpecWriteResult{
		Path:      relPath,
		FeatureID: doc.ID,
		Hash:      sha256Hex([]byte(content)),
		CommitSHA: sha,
		Doc:       doc,
	}, nil
}

// UpdateFeature implements the UpdateFeature operation.
func (s *Service) UpdateFeature(ctx context.Context, projectID string, input UpdateSpecInput, secret string) (SpecWriteResult, error) {
	if !s.VerifyApprovalSecret(secret) {
		return SpecWriteResult{}, apierr.New(apierr.KindForbidden, "SPEC_USER_ONLY", "Only the desktop app can edit a spec", nil)
	}
	root, err := s.resolveProjectRoot(ctx, projectID)
	if err != nil {
		return SpecWriteResult{}, err
	}
	relPath := strings.TrimSpace(input.Path)
	absPath, err := resolveContainedPath(root, relPath)
	if err != nil {
		return SpecWriteResult{}, err
	}

	doc, parseErr := Parse(input.Content)
	if parseErr != nil {
		return SpecWriteResult{}, parseErrToAPI(parseErr)
	}

	unlock := s.lockWorktree(root)
	defer unlock()

	existingRaw, err := os.ReadFile(absPath)
	if err != nil {
		if os.IsNotExist(err) {
			return SpecWriteResult{}, apierr.NotFound("SPEC_FILE_NOT_FOUND", fmt.Sprintf("Spec file %q not found", relPath))
		}
		return SpecWriteResult{}, err
	}
	dirty, statusErr := gitexec.StatusPorcelainPaths(ctx, root, relPath)
	if statusErr != nil {
		return SpecWriteResult{}, statusErr
	}
	if len(dirty) > 0 {
		return SpecWriteResult{}, apierr.New(apierr.KindConflict, "SPEC_FILE_DIRTY", fmt.Sprintf("Spec file %q has uncommitted changes; commit or discard them first", relPath), nil)
	}

	currentHash := sha256Hex(existingRaw)
	if strings.TrimSpace(input.ExpectedHash) != "" && strings.TrimSpace(input.ExpectedHash) != currentHash {
		return SpecWriteResult{}, apierr.New(apierr.KindConflict, "SPEC_STALE", "Spec file changed since it was last read", map[string]any{
			"currentHash": currentHash,
		})
	}

	content := input.Content
	if !strings.HasSuffix(content, "\n") {
		content += "\n"
	}
	if err := os.WriteFile(absPath, []byte(content), 0o600); err != nil {
		return SpecWriteResult{}, err
	}

	commits, _ := gitexec.LogFile(ctx, root, relPath, 200)
	nextVersion := len(commits) + 1
	summary := strings.TrimSpace(input.Summary)
	if summary == "" {
		summary = "update " + doc.Title
	}
	commitMsg := fmt.Sprintf("spec: %s v%d, %s", doc.ID, nextVersion, summary)
	sha, err := gitexec.CommitPaths(ctx, root, commitMsg, []string{relPath})
	if err != nil {
		return SpecWriteResult{}, err
	}

	_, _ = s.ReindexProject(ctx, projectID)
	s.publish(projectID)

	return SpecWriteResult{
		Path:      relPath,
		FeatureID: doc.ID,
		Hash:      sha256Hex([]byte(content)),
		CommitSHA: sha,
		Doc:       doc,
	}, nil
}

// CommitSpecFilesInDir writes and commits one or more spec files in a target worktree
// (used for plan-branch commits without touching the project's checked-out branch).
func CommitSpecFilesInDir(ctx context.Context, worktreeDir string, files map[string]string, commitMsg string) (string, error) {
	if len(files) == 0 {
		return "", fmt.Errorf("no spec files to commit")
	}
	relPaths := make([]string, 0, len(files))
	absPaths := make(map[string]string, len(files))
	for relPath := range files {
		absPath, err := resolveContainedPath(worktreeDir, relPath)
		if err != nil {
			return "", err
		}
		dirty, statusErr := gitexec.StatusPorcelainPaths(ctx, worktreeDir, relPath)
		if statusErr != nil {
			return "", statusErr
		}
		if len(dirty) > 0 {
			return "", apierr.New(apierr.KindConflict, "SPEC_FILE_DIRTY", fmt.Sprintf("Spec file %q has uncommitted changes", relPath), nil)
		}
		relPaths = append(relPaths, relPath)
		absPaths[relPath] = absPath
	}
	slices.Sort(relPaths)

	for _, relPath := range relPaths {
		content := files[relPath]
		if !strings.HasSuffix(content, "\n") {
			content += "\n"
		}
		absPath := absPaths[relPath]
		if err := os.MkdirAll(filepath.Dir(absPath), 0o750); err != nil {
			return "", err
		}
		if err := os.WriteFile(absPath, []byte(content), 0o600); err != nil {
			return "", err
		}
	}

	return gitexec.CommitPaths(ctx, worktreeDir, commitMsg, relPaths)
}
