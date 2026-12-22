// Fork addition (Map): read-only crew overlay data builder combining crew_job_seats,
// session_commit_attribution, uncommitted diff, and pen handoff timeline.
package codemap

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

// CrewStoreReader is the read-only subset of sqlite/store used by the crew overlay.
type CrewStoreReader interface {
	GetCrewJob(ctx context.Context, jobID string) (domain.CrewJob, bool, error)
	CrewMembers(ctx context.Context, projectID domain.ProjectID) ([]domain.CrewMember, error)
	ListCrewMessagesAfter(ctx context.Context, jobID string, afterSequence int64) ([]domain.CrewRoomMessage, error)
	SessionCommitAttribution(ctx context.Context, id domain.SessionID) (string, error)
}

// WithCrewReader attaches a CrewStoreReader (used in tests; NewDaemonService auto-detects it from store).
func WithCrewReader(r CrewStoreReader) Option {
	return func(s *Service) { s.rawStore = r }
}

// CrewOverlay reads a crew job's member file marks and pen timeline (read-only).
func (s *Service) CrewOverlay(ctx context.Context, projectID, checkout, jobID string) (CrewOverlayResponse, error) {
	reader, ok := s.rawStore.(CrewStoreReader)
	if !ok || reader == nil {
		_, _, _, release, err := s.acquireEntry(ctx, projectID, checkout, true)
		if err != nil {
			return CrewOverlayResponse{}, err
		}
		defer release()
		return CrewOverlayResponse{
			JobID:           jobID,
			Attributed:      false,
			AttributionNote: "Crew data is unavailable for this project.",
			Members:         []CrewMemberMark{},
			Timeline:        []CrewPenSegment{},
		}, nil
	}

	job, err := loadCrewJob(ctx, reader, projectID, jobID)
	if err != nil {
		return CrewOverlayResponse{}, err
	}

	var (
		entry         *checkoutEntry
		st            *Store
		release       func()
		isJobWorktree bool
	)
	trimmedCheckout := strings.TrimSpace(checkout)
	if trimmedCheckout == "" && job.OwnerSessionID != "" {
		if e, sStore, _, rel, rErr := s.acquireEntry(ctx, projectID, string(job.OwnerSessionID), true); rErr == nil {
			entry, st, release, isJobWorktree = e, sStore, rel, true
		}
	}
	if entry == nil {
		e, sStore, _, rel, rErr := s.acquireEntry(ctx, projectID, trimmedCheckout, true)
		if rErr != nil {
			return CrewOverlayResponse{}, rErr
		}
		entry, st, release = e, sStore, rel
		isJobWorktree = trimmedCheckout != "" && (trimmedCheckout == string(job.OwnerSessionID) ||
			slices.ContainsFunc(job.Seats, func(seat domain.CrewJobSeat) bool { return string(seat.SessionID) == trimmedCheckout }))
	}
	defer release()
	// acquireEntry may have waited for a full build, so read the job again.
	job, err = loadCrewJob(ctx, reader, projectID, jobID)
	if err != nil {
		return CrewOverlayResponse{}, err
	}
	return computeCrewOverlay(ctx, st, entry.checkoutPath, job, reader, isJobWorktree)
}

func loadCrewJob(ctx context.Context, reader CrewStoreReader, projectID, jobID string) (domain.CrewJob, error) {
	job, found, err := reader.GetCrewJob(ctx, jobID)
	if err != nil {
		return domain.CrewJob{}, err
	}
	if !found || string(job.ProjectID) != projectID {
		return domain.CrewJob{}, apierr.NotFound("CODEMAP_CREW_JOB_NOT_FOUND", fmt.Sprintf("Crew job %q not found", jobID))
	}
	return job, nil
}

func computeCrewOverlay(
	ctx context.Context,
	st *Store,
	checkoutRoot string,
	job domain.CrewJob,
	reader CrewStoreReader,
	isJobWorktree bool,
) (CrewOverlayResponse, error) {
	roster, err := reader.CrewMembers(ctx, job.ProjectID)
	if err != nil {
		return CrewOverlayResponse{}, err
	}
	memberInfo := map[string]domain.CrewMember{}
	for _, m := range roster {
		memberInfo[m.ID] = m
	}

	// Build file -> group map from stored codemap files.
	filesList, err := st.ListFiles(ctx)
	if err != nil {
		return CrewOverlayResponse{}, err
	}
	fileToGroup := make(map[string]string, len(filesList))
	for _, f := range filesList {
		fileToGroup[f.Path] = f.GroupID
	}
	groupForFile := func(rel string) string {
		rel = filepath.ToSlash(rel)
		if g, ok := fileToGroup[rel]; ok && g != "" {
			return g
		}
		lang, _, _ := classifyFileLanguage(rel)
		g, _ := GroupIDForPath(rel, lang, "")
		return g
	}

	// Read each seat's session_commit_attribution trailer.
	trailerToMember := map[string]string{}
	memberSessions := map[string]string{}
	for _, seat := range job.Seats {
		if seat.SessionID == "" {
			continue
		}
		memberSessions[seat.MemberID] = string(seat.SessionID)
		if coAuthor, err := reader.SessionCommitAttribution(ctx, seat.SessionID); err == nil && strings.TrimSpace(coAuthor) != "" {
			trailerToMember[strings.ToLower(strings.TrimSpace(coAuthor))] = seat.MemberID
		}
	}

	// Inspect git commits on the job branch to attribute files per member via session_commit_attribution.
	onJobWorktree := isJobWorktree
	if !onJobWorktree && job.Branch != "" {
		headBranch, _ := readGitHead(ctx, checkoutRoot)
		onJobWorktree = headBranch == job.Branch
	}
	targetRef := "HEAD"
	if !onJobWorktree && strings.TrimSpace(job.Branch) != "" {
		if err := validateGitRef(job.Branch); err != nil {
			return CrewOverlayResponse{}, err
		}
		targetRef = strings.TrimSpace(job.Branch)
	}
	baseRef := resolveBaseRef(ctx, checkoutRoot, "", job.Branch)
	commits := readBranchCommitFiles(ctx, checkoutRoot, baseRef, targetRef)
	memberFileSet := map[string]map[string]bool{}
	allTouched := map[string]bool{}
	attributedAny := false

	for _, c := range commits {
		matchedMember := matchCommitMember(c.body, trailerToMember)
		for _, fp := range c.files {
			allTouched[fp] = true
			if matchedMember != "" {
				attributedAny = true
				if memberFileSet[matchedMember] == nil {
					memberFileSet[matchedMember] = map[string]bool{}
				}
				memberFileSet[matchedMember][fp] = true
			}
		}
	}

	// Uncommitted working-tree diff belongs to the current pen holder only when inspecting the job's own worktree.
	var dirtyFiles []string
	if onJobWorktree {
		dirtyFiles = readUncommittedFiles(ctx, checkoutRoot)
	}
	var activeFile string
	if len(dirtyFiles) > 0 {
		activeFile = dirtyFiles[0]
		for _, fp := range dirtyFiles {
			allTouched[fp] = true
			if job.Pen != "" {
				attributedAny = true
				if memberFileSet[job.Pen] == nil {
					memberFileSet[job.Pen] = map[string]bool{}
				}
				memberFileSet[job.Pen][fp] = true
			}
		}
	}

	// Build pen timeline from room handoff messages + job timestamps.
	msgs, err := reader.ListCrewMessagesAfter(ctx, job.ID, 0)
	if err != nil {
		return CrewOverlayResponse{}, err
	}
	startTime := job.CreatedAt
	if startTime.IsZero() && len(msgs) > 0 {
		startTime = msgs[0].CreatedAt
	}
	endTime := job.UpdatedAt
	if endTime.IsZero() || endTime.Before(startTime) {
		endTime = time.Now().UTC()
	}
	durationMin := int(endTime.Sub(startTime).Minutes())
	if durationMin < 1 {
		durationMin = 1
	}

	timeline := buildPenTimeline(job, msgs, memberInfo, memberFileSet, groupForFile, startTime, durationMin)

	// Build member marks list in seat order.
	members := make([]CrewMemberMark, 0, len(job.Seats))
	for _, seat := range job.Seats {
		m := memberInfo[seat.MemberID]
		name := m.Name
		if name == "" {
			name = seat.MemberID
		}
		role := string(m.Role)
		status := "next"
		if seat.CompletedAt != nil && !seat.CompletedAt.IsZero() {
			status = "done"
		} else if job.Pen == seat.MemberID {
			status = "editing"
		} else if strings.Contains(strings.ToLower(name), "captain") || strings.Contains(strings.ToLower(name), "review") {
			status = "reading"
		}

		files := sortedKeys(memberFileSet[seat.MemberID])
		grpSet := map[string]bool{}
		for _, fp := range files {
			if g := groupForFile(fp); g != "" {
				grpSet[g] = true
			}
		}
		mark := CrewMemberMark{
			MemberID:  seat.MemberID,
			Name:      name,
			Role:      role,
			Status:    status,
			Files:     files,
			Groups:    sortedKeys(grpSet),
			SessionID: memberSessions[seat.MemberID],
		}
		if job.Pen == seat.MemberID && activeFile != "" {
			mark.ActiveFile = activeFile
		}
		members = append(members, mark)
	}

	penName := job.Pen
	if m, ok := memberInfo[job.Pen]; ok && m.Name != "" {
		penName = m.Name
	}

	res := CrewOverlayResponse{
		JobID:           job.ID,
		Title:           job.Title,
		Branch:          job.Branch,
		Phase:           string(job.Phase),
		PenMemberID:     job.Pen,
		PenMemberName:   penName,
		DurationMinutes: durationMin,
		TotalFiles:      len(allTouched),
		Attributed:      attributedAny,
		Members:         members,
		Timeline:        timeline,
	}
	if !attributedAny {
		unattr := sortedKeys(allTouched)
		grpSet := map[string]bool{}
		for _, fp := range unattr {
			if g := groupForFile(fp); g != "" {
				grpSet[g] = true
			}
		}
		res.UnattributedFiles = unattr
		res.UnattributedGroups = sortedKeys(grpSet)
		res.AttributionNote = "Member attribution is unavailable for this job's commits; showing the job diff without faces."
	}
	return res, nil
}

type commitFiles struct {
	body  string
	files []string
}

func readBranchCommitFiles(ctx context.Context, root, base, target string) []commitFiles {
	if err := validateGitRef(base); err != nil {
		return nil
	}
	target = strings.TrimSpace(target)
	if target == "" {
		target = "HEAD"
	}
	if err := validateGitRef(target); err != nil {
		return nil
	}
	revRange := target
	if base != "" && base != target {
		revRange = base + ".." + target
	}
	cmd := process.CommandContext(ctx, "git", "log", "--format=---COMMIT---%n%B%n---FILES---", "--name-only", revRange, "--")
	cmd.Dir = root
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	blocks := strings.Split(string(out), "---COMMIT---")
	var res []commitFiles
	for _, blk := range blocks {
		blk = strings.TrimSpace(blk)
		if blk == "" {
			continue
		}
		parts := strings.SplitN(blk, "---FILES---", 2)
		cf := commitFiles{body: strings.TrimSpace(parts[0])}
		if len(parts) == 2 {
			for _, line := range strings.Split(strings.TrimSpace(parts[1]), "\n") {
				line = strings.TrimSpace(line)
				if line != "" {
					cf.files = append(cf.files, filepath.ToSlash(line))
				}
			}
		}
		res = append(res, cf)
	}
	return res
}

func readUncommittedFiles(ctx context.Context, root string) []string {
	seen := map[string]bool{}
	for _, args := range [][]string{
		{"diff", "--name-only", "HEAD"},
		{"ls-files", "--others", "--exclude-standard"},
	} {
		cmd := process.CommandContext(ctx, "git", args...)
		cmd.Dir = root
		out, err := cmd.Output()
		if err != nil {
			continue
		}
		for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
			line = strings.TrimSpace(line)
			if line != "" {
				seen[filepath.ToSlash(line)] = true
			}
		}
	}
	return sortedKeys(seen)
}

func matchCommitMember(body string, trailerToMember map[string]string) string {
	low := strings.ToLower(body)
	for trailer, memberID := range trailerToMember {
		if trailer != "" && strings.Contains(low, trailer) {
			return memberID
		}
	}
	return ""
}

func buildPenTimeline(
	job domain.CrewJob,
	msgs []domain.CrewRoomMessage,
	memberInfo map[string]domain.CrewMember,
	memberFiles map[string]map[string]bool,
	groupForFile func(string) string,
	startTime time.Time,
	durationMin int,
) []CrewPenSegment {
	type handoffPoint struct {
		memberID string
		atMin    int
	}
	var points []handoffPoint
	for _, msg := range msgs {
		if msg.Kind != domain.CrewMessageHandoff || msg.HandoffToID == "" {
			continue
		}
		mins := int(msg.CreatedAt.Sub(startTime).Minutes())
		if mins < 0 {
			mins = 0
		}
		if mins > durationMin {
			mins = durationMin
		}
		if len(points) == 0 && msg.AuthorID != "" && mins > 0 {
			points = append(points, handoffPoint{memberID: msg.AuthorID, atMin: 0})
		}
		points = append(points, handoffPoint{memberID: msg.HandoffToID, atMin: mins})
	}
	if len(points) == 0 && job.Pen != "" {
		points = append(points, handoffPoint{memberID: job.Pen, atMin: 0})
	}
	sort.Slice(points, func(i, j int) bool { return points[i].atMin < points[j].atMin })

	segs := make([]CrewPenSegment, 0, len(points))
	for i, pt := range points {
		endMin := durationMin
		if i+1 < len(points) {
			endMin = points[i+1].atMin
		}
		if endMin < pt.atMin {
			endMin = pt.atMin
		}
		name := pt.memberID
		if m, ok := memberInfo[pt.memberID]; ok && m.Name != "" {
			name = m.Name
		}
		files := sortedKeys(memberFiles[pt.memberID])
		grpSet := map[string]bool{}
		for _, fp := range files {
			if g := groupForFile(fp); g != "" {
				grpSet[g] = true
			}
		}
		segs = append(segs, CrewPenSegment{
			MemberID: pt.memberID,
			Name:     name,
			StartMin: pt.atMin,
			EndMin:   endMin,
			Files:    files,
			Groups:   sortedKeys(grpSet),
		})
	}
	return segs
}
