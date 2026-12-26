package planviz

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aoagents/agent-orchestrator/backend/internal/adapters/agent/nativeconfig"
)

const (
	// ClaudeActiveWindow is the recency cutoff for active Claude Code plans.
	ClaudeActiveWindow = 24 * time.Hour
	// MaxClaudeFileBytes skips any file larger than 1 MiB.
	MaxClaudeFileBytes = 1 << 20
	// MaxClaudeFilesPerScan caps the total files read during one rescan.
	MaxClaudeFilesPerScan = 500
	// ClaudeItemClauseMaxRunes is the soft word-boundary truncation width for checklist clauses.
	ClaudeItemClauseMaxRunes = 70
)

// ClaudeDirEnv overrides the Claude Code root directory (set to "off" to disable).
const ClaudeDirEnv = "AO_PLANVIZ_CLAUDE_DIR"

// ResolveClaudeDir returns the configured Claude Code directory and whether reading is enabled.
// AO_PLANVIZ_CLAUDE_DIR overrides everything ("off" disables reading); otherwise it
// delegates to nativeconfig.Resolve (honoring CLAUDE_CONFIG_DIR and defaulting to ~/.claude).
func ResolveClaudeDir() (string, bool) {
	if env, ok := os.LookupEnv(ClaudeDirEnv); ok {
		trimmed := strings.TrimSpace(env)
		if trimmed == "" || strings.EqualFold(trimmed, "off") {
			return "", false
		}
		return filepath.Clean(trimmed), true
	}
	dir, err := nativeconfig.Resolve(nil, "CLAUDE_CONFIG_DIR", ".claude")
	if err != nil || dir == "" {
		return "", false
	}
	return dir, true
}

// sanitizePlanSegment strips characters outside [a-zA-Z0-9._-] for URL-safe plan IDs.
func sanitizePlanSegment(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == '-' {
			b.WriteRune(r)
		} else {
			b.WriteByte('-')
		}
	}
	out := strings.Trim(b.String(), "-")
	if out == "" {
		return "plan"
	}
	return out
}

// isRegularNonSymlink verifies via Lstat that path is a regular file (never a symlink)
// and returns its FileInfo.
func isRegularNonSymlink(path string) (os.FileInfo, bool) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, false
	}
	if info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return nil, false
	}
	return info, true
}

// isDirNonSymlink verifies via Lstat that path is a real directory (never a symlink).
func isDirNonSymlink(path string) bool {
	info, err := os.Lstat(path)
	if err != nil {
		return false
	}
	return info.Mode()&os.ModeSymlink == 0 && info.IsDir()
}

// readBoundedRegularFile reads up to MaxClaudeFileBytes from a regular non-symlink file.
func readBoundedRegularFile(path string) ([]byte, os.FileInfo, bool, error) {
	info, ok := isRegularNonSymlink(path)
	if !ok {
		return nil, nil, false, nil
	}
	if info.Size() > MaxClaudeFileBytes {
		return nil, info, false, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, info, true, err
	}
	defer func() { _ = f.Close() }()
	data, err := io.ReadAll(io.LimitReader(f, MaxClaudeFileBytes+1))
	if err != nil {
		return nil, info, true, err
	}
	if int64(len(data)) > MaxClaudeFileBytes {
		return nil, info, false, nil
	}
	return data, info, true, nil
}

// FirstClause extracts the leading clause of a checklist line and wraps at a word
// boundary around ClaudeItemClauseMaxRunes.
func FirstClause(line string) string {
	s := strings.TrimSpace(line)
	if s == "" {
		return ""
	}
	// Strip leading markdown bold markers if the whole clause is wrapped.
	s = strings.TrimPrefix(s, "**")
	s = strings.ReplaceAll(s, "**", "")

	// Cut on sentence / clause delimiters when they occur early enough.
	for _, sep := range []string{". ", "; ", " — ", " – "} {
		if idx := strings.Index(s, sep); idx > 0 {
			s = strings.TrimSpace(s[:idx])
		}
	}
	if utf8.RuneCountInString(s) <= ClaudeItemClauseMaxRunes {
		return s
	}
	runes := []rune(s)
	cut := ClaudeItemClauseMaxRunes
	for cut > 20 && runes[cut] != ' ' {
		cut--
	}
	if cut <= 20 {
		cut = ClaudeItemClauseMaxRunes
	}
	return strings.TrimSpace(string(runes[:cut])) + "…"
}

func splitStageHeading(heading string) (title, subtitle string) {
	for _, sep := range []string{" — ", " – ", ": ", " - "} {
		if idx := strings.Index(heading, sep); idx > 0 {
			return strings.TrimSpace(heading[:idx]), strings.TrimSpace(heading[idx+len(sep):])
		}
	}
	return strings.TrimSpace(heading), ""
}

// ParsedClaudePlan holds the structured result of parsing one Claude Code plan markdown file.
type ParsedClaudePlan struct {
	Title       string
	Stages      []PlanStage
	Done        int
	Total       int
	StepStates  []StepStatus
	CurrentNext string
}

// ParseClaudePlanMarkdown parses a Claude Code plan markdown file into stages,
// checklist counts, step states, and the first unticked item text in a single pass.
func ParseClaudePlanMarkdown(fallbackName, content string) ParsedClaudePlan {
	var res ParsedClaudePlan
	scanner := bufio.NewScanner(strings.NewReader(content))
	scanner.Buffer(make([]byte, 0, 64*1024), MaxClaudeFileBytes)

	var currentHeading string
	var currentItems []PlanStageItem
	nextMarked := false
	itemIdx := 0

	flushStage := func() {
		if len(currentItems) == 0 {
			return
		}
		hTitle, hSub := splitStageHeading(currentHeading)
		if hTitle == "" {
			hTitle = "Checklist"
		}
		stageDone := 0
		for _, it := range currentItems {
			if it.Checked {
				stageDone++
			}
		}
		res.Stages = append(res.Stages, PlanStage{
			Title:    hTitle,
			Subtitle: hSub,
			Done:     stageDone,
			Total:    len(currentItems),
			Items:    currentItems,
		})
		currentItems = nil
	}

	inFence := false
	for scanner.Scan() {
		line := scanner.Text()
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "```") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		if strings.HasPrefix(trimmed, "# ") && res.Title == "" {
			res.Title = strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
			continue
		}
		if strings.HasPrefix(trimmed, "## ") || strings.HasPrefix(trimmed, "### ") {
			flushStage()
			currentHeading = strings.TrimSpace(strings.TrimLeft(trimmed, "#"))
			continue
		}

		checked, text, ok := parseChecklistLine(trimmed)
		if !ok {
			continue
		}
		itemIdx++
		res.Total++
		clause := FirstClause(text)
		isNext := false
		if checked {
			res.Done++
			res.StepStates = append(res.StepStates, StepCompleted)
		} else {
			res.StepStates = append(res.StepStates, StepPending)
			if !nextMarked {
				nextMarked = true
				isNext = true
				res.CurrentNext = clause
			}
		}
		currentItems = append(currentItems, PlanStageItem{
			Index:    itemIdx,
			Text:     clause,
			FullText: text,
			Checked:  checked,
			Next:     isNext,
		})
	}
	flushStage()

	if res.Title == "" {
		res.Title = fallbackName
	}
	return res
}

func parseChecklistLine(trimmed string) (checked bool, text string, ok bool) {
	prefixes := []struct {
		p       string
		checked bool
	}{
		{"- [ ] ", false},
		{"- [x] ", true},
		{"- [X] ", true},
		{"* [ ] ", false},
		{"* [x] ", true},
		{"* [X] ", true},
	}
	for _, pref := range prefixes {
		if strings.HasPrefix(trimmed, pref.p) {
			t := strings.TrimSpace(strings.TrimPrefix(trimmed, pref.p))
			if t == "" {
				return false, "", false
			}
			return pref.checked, t, true
		}
	}
	return false, "", false
}

// claudeTaskFile mirrors ~/.claude/tasks/<session-id>/<n>.json.
type claudeTaskFile struct {
	ID          string   `json:"id"`
	Subject     string   `json:"subject"`
	Description string   `json:"description"`
	ActiveForm  string   `json:"activeForm"`
	Status      string   `json:"status"`
	Blocks      []string `json:"blocks"`
	BlockedBy   []string `json:"blockedBy"`
}

// taskStatusRecord tracks observed in-memory transition timestamps while AO runs.
type taskStatusRecord struct {
	status    StepStatus
	startedAt *time.Time
	endedAt   *time.Time
}

// lookupClaudeProjectNames maps <session-id> -> human folder name ONLY for the
// given sessionIDs by probing <root>/projects/<slug>/<session-id>.jsonl with os.Lstat.
// It never opens, reads, or enumerates unrelated chat-log files.
func lookupClaudeProjectNames(root string, sessionIDs []string) map[string]string {
	result := map[string]string{}
	if len(sessionIDs) == 0 {
		return result
	}
	projectsDir := filepath.Join(root, "projects")
	if !isDirNonSymlink(projectsDir) {
		return result
	}
	slugs, err := os.ReadDir(projectsDir)
	if err != nil {
		return result
	}
	remaining := make(map[string]struct{}, len(sessionIDs))
	for _, id := range sessionIDs {
		if id != "" {
			remaining[id] = struct{}{}
		}
	}
	for _, slugEntry := range slugs {
		if len(remaining) == 0 {
			break
		}
		if slugEntry.Type()&os.ModeSymlink != 0 || !slugEntry.IsDir() {
			continue
		}
		slugName := slugEntry.Name()
		folderLabel := folderNameFromProjectSlug(slugName)
		slugPath := filepath.Join(projectsDir, slugName)
		for sessID := range remaining {
			info, err := os.Lstat(filepath.Join(slugPath, sessID+".jsonl"))
			if err != nil {
				continue
			}
			if info.Mode()&os.ModeSymlink != 0 || info.IsDir() {
				continue
			}
			result[sessID] = folderLabel
			delete(remaining, sessID)
		}
	}
	return result
}

// Machine-readable graph fallback codes returned in PlanDetail.GraphNote.
const (
	GraphNoteCycle      = "cycle"
	GraphNoteMissingDep = "missing_dep"
)

func folderNameFromProjectSlug(slug string) string {
	trimmed := strings.Trim(slug, "-")
	if trimmed == "" {
		return ""
	}
	// Claude Code encodes /Users/alice/work/repo as -Users-alice-work-repo.
	// Use the trailing segment when unambiguous, or keep short kebab suffixes intact
	// after common parent path prefixes.
	parts := strings.Split(trimmed, "-")
	if len(parts) <= 1 {
		return trimmed
	}
	// Walk past leading root path components (Users/<user>, home/<user>, Volumes/<vol>, Work, code, src, repos, projects).
	start := 0
	for i := 0; i < len(parts)-1; i++ {
		lower := strings.ToLower(parts[i])
		if lower == "users" || lower == "home" || lower == "volumes" {
			if i+2 < len(parts) {
				start = i + 2
				continue
			}
		}
		if lower == "work" || lower == "repos" || lower == "projects" || lower == "code" || lower == "src" || lower == "dev" || lower == "workspace" {
			if i+1 < len(parts) {
				start = i + 1
			}
		}
	}
	label := strings.Join(parts[start:], "-")
	if label == "" {
		return parts[len(parts)-1]
	}
	return label
}

func mapClaudeTaskStatus(raw string) StepStatus {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "in_progress", "in-progress", "running":
		return StepInProgress
	case "completed", "done":
		return StepCompleted
	default:
		return StepPending
	}
}

// buildClaudeTaskPlan parses one task list directory (<root>/tasks/<sessionID>) into a PlanDetail.
func buildClaudeTaskPlan(
	sessionID string,
	dirPath string,
	projectName string,
	now time.Time,
	budget *int,
	tracker map[string]*taskStatusRecord,
	cache *claudeScanCache,
	seenTaskPaths map[string]struct{},
	firstScan bool,
) (PlanDetail, bool) {
	entries, err := os.ReadDir(dirPath)
	if err != nil {
		return PlanDetail{}, false
	}

	var tasks []claudeTaskFile
	var newestMod time.Time
	var readErrors int

	for _, entry := range entries {
		if *budget <= 0 {
			break
		}
		if !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		fullPath := filepath.Join(dirPath, entry.Name())
		statInfo, statErr := os.Lstat(fullPath)
		if statErr != nil || statInfo.Mode()&os.ModeSymlink != 0 || !statInfo.Mode().IsRegular() || statInfo.Size() > MaxClaudeFileBytes {
			continue
		}
		*budget--
		if seenTaskPaths != nil {
			seenTaskPaths[fullPath] = struct{}{}
		}
		if mt := statInfo.ModTime(); mt.After(newestMod) {
			newestMod = mt
		}
		statKey := fileStatKey{modUnixNano: statInfo.ModTime().UTC().UnixNano(), size: statInfo.Size()}
		if cache != nil {
			if cached, hit := cache.tasks[fullPath]; hit && cached.key == statKey {
				if cached.readErr {
					readErrors++
				} else {
					tasks = append(tasks, cached.task)
				}
				continue
			}
		}

		data, info, readAttempted, readErr := readBoundedRegularFile(fullPath)
		if !readAttempted {
			continue
		}
		if info != nil && info.ModTime().After(newestMod) {
			newestMod = info.ModTime()
		}
		if readErr != nil {
			readErrors++
			if cache != nil {
				delete(cache.tasks, fullPath)
			}
			continue
		}
		var task claudeTaskFile
		if err := json.Unmarshal(data, &task); err != nil {
			readErrors++
			if cache != nil {
				delete(cache.tasks, fullPath)
			}
			continue
		}
		if strings.TrimSpace(task.ID) == "" {
			task.ID = strings.TrimSuffix(entry.Name(), ".json")
		}
		if strings.TrimSpace(task.Subject) == "" {
			readErrors++
			if cache != nil {
				delete(cache.tasks, fullPath)
			}
			continue
		}
		if cache != nil {
			cache.tasks[fullPath] = cachedTaskEntry{key: statKey, task: task}
		}
		tasks = append(tasks, task)
	}

	if len(tasks) == 0 && readErrors == 0 {
		return PlanDetail{}, false
	}

	planID := claudeTasksPlanID(sessionID)
	older := !newestMod.IsZero() && now.Sub(newestMod) > ClaudeActiveWindow

	if len(tasks) == 0 && readErrors > 0 {
		ts := newestMod.UTC()
		return PlanDetail{
			PlanSummary: PlanSummary{
				ID:        planID,
				Source:    SourceClaudeTasks,
				Title:     claudeTaskTitle(projectName),
				State:     StateIdle,
				UpdatedAt: &ts,
				ReadError: "read_error",
				Older:     older,
			},
		}, true
	}

	// Sort tasks numerically by ID when possible, else lexically.
	slices.SortStableFunc(tasks, func(a, b claudeTaskFile) int {
		ai, aErr := strconv.Atoi(a.ID)
		bi, bErr := strconv.Atoi(b.ID)
		if aErr == nil && bErr == nil && ai != bi {
			return ai - bi
		}
		return strings.Compare(a.ID, b.ID)
	})

	idSet := make(map[string]bool, len(tasks))
	for _, t := range tasks {
		idSet[t.ID] = true
	}

	var edges []PlanEdge
	missingDep := false
	for _, t := range tasks {
		for _, dep := range t.BlockedBy {
			dep = strings.TrimSpace(dep)
			if dep == "" {
				continue
			}
			if !idSet[dep] {
				missingDep = true
				continue
			}
			edges = append(edges, PlanEdge{FromID: dep, ToID: t.ID})
		}
	}

	graphNote := ""
	if hasCycle(tasks, edges) {
		graphNote = GraphNoteCycle
		edges = nil
	} else if missingDep {
		graphNote = GraphNoteMissingDep
		edges = nil
	}

	steps := make([]TimedStep, 0, len(tasks))
	for i, t := range tasks {
		st := mapClaudeTaskStatus(t.Status)
		key := sessionID + "/" + t.ID
		var startedAt, endedAt *time.Time

		if tracker != nil {
			rec, seen := tracker[key]
			if !seen {
				rec = &taskStatusRecord{status: st}
				tracker[key] = rec
				if !firstScan {
					rec.startedAt, rec.endedAt, _ = advanceTimes(StepPending, st, nil, nil, now)
				}
			} else if rec.status != st {
				rec.startedAt, rec.endedAt, _ = advanceTimes(rec.status, st, rec.startedAt, rec.endedAt, now)
				rec.status = st
			}
			if rec.startedAt != nil {
				startedAt = cloneTime(*rec.startedAt)
			}
			if rec.endedAt != nil {
				endedAt = cloneTime(*rec.endedAt)
			}
		}

		steps = append(steps, TimedStep{
			Index:           i + 1,
			TaskID:          t.ID,
			Text:            strings.TrimSpace(t.Subject),
			Status:          st,
			Note:            strings.TrimSpace(t.Description),
			ActiveForm:      strings.TrimSpace(t.ActiveForm),
			StartedAt:       startedAt,
			EndedAt:         endedAt,
			AddedAtRevision: 1,
		})
	}

	tally := tallySteps(steps)
	state := StateIdle
	switch {
	case tally.Done == tally.Total && tally.Total > 0:
		state = StateFinished
	case now.Sub(newestMod) <= ClaudeWorkingWindow:
		state = StateRunning
	}

	var updatedAt *time.Time
	if !newestMod.IsZero() {
		ts := newestMod.UTC()
		updatedAt = &ts
	}
	var readErrStr string
	if readErrors > 0 {
		readErrStr = "read_error"
	}

	return PlanDetail{
		PlanSummary: PlanSummary{
			ID:          planID,
			Source:      SourceClaudeTasks,
			Title:       claudeTaskTitle(projectName),
			ProjectName: projectName,
			State:       state,
			Current:     tally.Current,
			Next:        tally.Next,
			Done:        tally.Done,
			Total:       tally.Total,
			UpdatedAt:   updatedAt,
			StepStates:  tally.StepStates,
			ReadError:   readErrStr,
			Older:       older,
		},
		Steps:     steps,
		Edges:     edges,
		GraphNote: graphNote,
		Revision:  1,
	}, true
}

func claudeTaskTitle(projectName string) string {
	return strings.TrimSpace(projectName)
}

func hasCycle(tasks []claudeTaskFile, edges []PlanEdge) bool {
	if len(edges) == 0 {
		return false
	}
	inDeg := make(map[string]int, len(tasks))
	adj := make(map[string][]string, len(tasks))
	for _, t := range tasks {
		inDeg[t.ID] = 0
	}
	for _, e := range edges {
		if e.FromID == e.ToID {
			return true
		}
		adj[e.FromID] = append(adj[e.FromID], e.ToID)
		inDeg[e.ToID]++
	}
	queue := make([]string, 0, len(tasks))
	for id, deg := range inDeg {
		if deg == 0 {
			queue = append(queue, id)
		}
	}
	visited := 0
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		visited++
		for _, nxt := range adj[cur] {
			inDeg[nxt]--
			if inDeg[nxt] == 0 {
				queue = append(queue, nxt)
			}
		}
	}
	return visited < len(tasks)
}

type fileStatKey struct {
	modUnixNano int64
	size        int64
}

type cachedPlanEntry struct {
	key     fileStatKey
	parsed  ParsedClaudePlan
	readErr bool
}

type cachedTaskEntry struct {
	key     fileStatKey
	task    claudeTaskFile
	readErr bool
}

// claudeScanCache avoids re-reading and re-parsing unchanged files across rescans
// and caches session-id -> project-name lookups so only unknown IDs probe projects/.
type claudeScanCache struct {
	plans        map[string]cachedPlanEntry
	tasks        map[string]cachedTaskEntry
	projectNames map[string]string
}

func newClaudeScanCache() *claudeScanCache {
	return &claudeScanCache{
		plans:        make(map[string]cachedPlanEntry),
		tasks:        make(map[string]cachedTaskEntry),
		projectNames: make(map[string]string),
	}
}

type claudePlanCandidate struct {
	name    string
	path    string
	modTime time.Time
	size    int64
	older   bool
}

type claudeTaskDirCandidate struct {
	sessionID string
	dirPath   string
	newestMod time.Time
	older     bool
}

// newestTaskJSONModTime also counts the folder's entries, so a caller can see that one was removed.
func newestTaskJSONModTime(dirPath string) (newest time.Time, entries int, found bool) {
	list, err := os.ReadDir(dirPath)
	if err != nil {
		return time.Time{}, 0, false
	}
	for _, e := range list {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		info, err := os.Lstat(filepath.Join(dirPath, e.Name()))
		if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
			continue
		}
		found = true
		if mt := info.ModTime().UTC(); mt.After(newest) {
			newest = mt
		}
	}
	return newest, len(list), found
}

// ScanClaudeRoot performs a single read-only bounded scan of <root>/plans and <root>/tasks.
// Plan files and task lists each have their own MaxClaudeFilesPerScan file budget,
// filtered by modified time (24h active window) via os.Lstat before reading or counting.
// Project names are looked up only for task lists that pass the filter.
func ScanClaudeRoot(root string, now time.Time, tracker map[string]*taskStatusRecord, firstScan, includeOlder bool) map[string]PlanDetail {
	return scanClaudeRootCached(root, now, tracker, nil, firstScan, includeOlder)
}

func scanClaudeRootCached(root string, now time.Time, tracker map[string]*taskStatusRecord, cache *claudeScanCache, firstScan, includeOlder bool) map[string]PlanDetail {
	out, _ := scanClaudeRootWithActiveDirs(root, now, tracker, cache, firstScan, includeOlder)
	return out
}

func scanClaudeRootWithActiveDirs(root string, now time.Time, tracker map[string]*taskStatusRecord, cache *claudeScanCache, firstScan, includeOlder bool) (map[string]PlanDetail, []string) {
	out := map[string]PlanDetail{}
	if root == "" || !isDirNonSymlink(root) {
		return out, nil
	}

	// 1. Plan files: <root>/plans/*.md (own budget, filtered by mtime before reading/counting).
	planBudget := MaxClaudeFilesPerScan
	seenPlanPaths := make(map[string]struct{})
	plansDir := filepath.Join(root, "plans")
	if isDirNonSymlink(plansDir) {
		if entries, err := os.ReadDir(plansDir); err == nil {
			var candidates []claudePlanCandidate
			for _, entry := range entries {
				if !strings.HasSuffix(entry.Name(), ".md") {
					continue
				}
				fullPath := filepath.Join(plansDir, entry.Name())
				info, err := os.Lstat(fullPath)
				if err != nil || info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
					continue
				}
				modTime := info.ModTime().UTC()
				older := now.Sub(modTime) > ClaudeActiveWindow
				if older && !includeOlder {
					continue
				}
				candidates = append(candidates, claudePlanCandidate{
					name:    entry.Name(),
					path:    fullPath,
					modTime: modTime,
					size:    info.Size(),
					older:   older,
				})
			}
			// Fresh plans first, newest first, so older plans never crowd out active ones.
			slices.SortStableFunc(candidates, func(a, b claudePlanCandidate) int {
				if a.older != b.older {
					if !a.older {
						return -1
					}
					return 1
				}
				if !a.modTime.Equal(b.modTime) {
					if a.modTime.After(b.modTime) {
						return -1
					}
					return 1
				}
				return strings.Compare(a.name, b.name)
			})

			for _, cand := range candidates {
				if planBudget <= 0 {
					break
				}
				if cand.size > MaxClaudeFileBytes {
					continue
				}
				planBudget--
				seenPlanPaths[cand.path] = struct{}{}
				base := strings.TrimSuffix(cand.name, ".md")
				planID := "cplan." + sanitizePlanSegment(base)
				modTime := cand.modTime
				older := cand.older
				displayPath := "~/.claude/plans/" + cand.name
				statKey := fileStatKey{modUnixNano: modTime.UnixNano(), size: cand.size}

				var parsed ParsedClaudePlan
				var hadReadErr bool
				hit := false
				if cache != nil {
					if cached, ok := cache.plans[cand.path]; ok && cached.key == statKey {
						parsed = cached.parsed
						hadReadErr = cached.readErr
						hit = true
					}
				}
				if !hit {
					data, info, readAttempted, readErr := readBoundedRegularFile(cand.path)
					if !readAttempted {
						continue
					}
					if info != nil {
						modTime = info.ModTime().UTC()
						older = now.Sub(modTime) > ClaudeActiveWindow
						statKey = fileStatKey{modUnixNano: modTime.UnixNano(), size: info.Size()}
					}
					if readErr != nil {
						hadReadErr = true
						if cache != nil {
							delete(cache.plans, cand.path)
						}
					} else {
						parsed = ParseClaudePlanMarkdown(base, string(data))
						if cache != nil {
							cache.plans[cand.path] = cachedPlanEntry{key: statKey, parsed: parsed}
						}
					}
				}

				if hadReadErr {
					out[planID] = PlanDetail{
						PlanSummary: PlanSummary{
							ID:        planID,
							Source:    SourceClaudePlan,
							Title:     base,
							FilePath:  displayPath,
							State:     StateIdle,
							UpdatedAt: &modTime,
							ReadError: "read_error",
							Older:     older,
						},
					}
					continue
				}

				state := StateIdle
				switch {
				case parsed.Total > 0 && parsed.Done == parsed.Total:
					state = StateFinished
				case parsed.Total > 0 && now.Sub(modTime) <= ClaudeWorkingWindow:
					state = StateRunning
				}
				out[planID] = PlanDetail{
					PlanSummary: PlanSummary{
						ID:         planID,
						Source:     SourceClaudePlan,
						Title:      parsed.Title,
						FilePath:   displayPath,
						State:      state,
						Current:    parsed.CurrentNext,
						Done:       parsed.Done,
						Total:      parsed.Total,
						UpdatedAt:  &modTime,
						StepStates: parsed.StepStates,
						Older:      older,
					},
					Stages:   parsed.Stages,
					Revision: 1,
				}
			}
		}
	}
	if cache != nil {
		for p := range cache.plans {
			if _, ok := seenPlanPaths[p]; !ok {
				delete(cache.plans, p)
			}
		}
	}

	// 2. Task lists: <root>/tasks/<session-id>/*.json (own budget, mtime-filtered before reading/counting).
	taskBudget := MaxClaudeFilesPerScan
	seenTaskPaths := make(map[string]struct{})
	seenTaskSessions := make(map[string]struct{})
	activeTaskDirs := []string{}
	tasksDir := filepath.Join(root, "tasks")
	if isDirNonSymlink(tasksDir) {
		if sessionDirs, err := os.ReadDir(tasksDir); err == nil {
			var taskDirs []claudeTaskDirCandidate
			for _, sessEntry := range sessionDirs {
				sessPath := filepath.Join(tasksDir, sessEntry.Name())
				if !isDirNonSymlink(sessPath) {
					continue
				}
				seenTaskSessions[sessEntry.Name()] = struct{}{}
				newestMod, _, hasJSON := newestTaskJSONModTime(sessPath)
				if !hasJSON {
					if info, err := os.Lstat(sessPath); err == nil && now.Sub(info.ModTime().UTC()) <= ClaudeActiveWindow {
						activeTaskDirs = append(activeTaskDirs, sessPath)
					}
					continue
				}
				older := now.Sub(newestMod) > ClaudeActiveWindow
				if !older {
					activeTaskDirs = append(activeTaskDirs, sessPath)
				}
				if older && !includeOlder {
					continue
				}
				taskDirs = append(taskDirs, claudeTaskDirCandidate{
					sessionID: sessEntry.Name(),
					dirPath:   sessPath,
					newestMod: newestMod,
					older:     older,
				})
			}
			// Fresh task lists first, newest first.
			slices.SortStableFunc(taskDirs, func(a, b claudeTaskDirCandidate) int {
				if a.older != b.older {
					if !a.older {
						return -1
					}
					return 1
				}
				if !a.newestMod.Equal(b.newestMod) {
					if a.newestMod.After(b.newestMod) {
						return -1
					}
					return 1
				}
				return strings.Compare(a.sessionID, b.sessionID)
			})

			// Look up project names ONLY for task lists not already cached.
			var unknownIDs []string
			projectNames := make(map[string]string, len(taskDirs))
			for _, td := range taskDirs {
				if cache != nil {
					if name, known := cache.projectNames[td.sessionID]; known {
						projectNames[td.sessionID] = name
						continue
					}
				}
				unknownIDs = append(unknownIDs, td.sessionID)
			}
			if len(unknownIDs) > 0 {
				resolved := lookupClaudeProjectNames(root, unknownIDs)
				for _, id := range unknownIDs {
					name := resolved[id]
					projectNames[id] = name
					if cache != nil && name != "" {
						cache.projectNames[id] = name
					}
				}
			}

			for _, td := range taskDirs {
				if taskBudget <= 0 {
					break
				}
				detail, ok := buildClaudeTaskPlan(
					td.sessionID,
					td.dirPath,
					projectNames[td.sessionID],
					now,
					&taskBudget,
					tracker,
					cache,
					seenTaskPaths,
					firstScan,
				)
				if ok {
					out[detail.ID] = detail
				}
			}
		}
	}
	if cache != nil {
		for p := range cache.tasks {
			if _, ok := seenTaskPaths[p]; !ok {
				delete(cache.tasks, p)
			}
		}
		for sid := range cache.projectNames {
			if _, ok := seenTaskSessions[sid]; !ok {
				delete(cache.projectNames, sid)
			}
		}
	}

	return out, activeTaskDirs
}
