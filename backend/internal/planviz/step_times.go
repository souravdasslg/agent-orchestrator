package planviz

import (
	"math"
	"strings"
	"time"
	"unicode"
)

// StepsEqual reports whether two step snapshots have the same trimmed texts and statuses.
func StepsEqual(a, b []StepSnapshot) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if strings.TrimSpace(a[i].Text) != strings.TrimSpace(b[i].Text) {
			return false
		}
		if a[i].Status != b[i].Status {
			return false
		}
		if a[i].OwnerID != b[i].OwnerID {
			return false
		}
	}
	return true
}

// TrimRevisions caps revisions to at most limit entries, keeping the first revision
// and the newest trailing revisions when over the limit.
func TrimRevisions(revs []Revision, limit int) []Revision {
	if limit < 2 || len(revs) <= limit {
		out := make([]Revision, len(revs))
		copy(out, revs)
		return out
	}
	out := make([]Revision, 0, limit)
	out = append(out, revs[0])
	out = append(out, revs[len(revs)-(limit-1):]...)
	return out
}

type trackedStep struct {
	text              string
	status            StepStatus
	worked            bool
	owner             *StepOwner
	note              string
	activeForm        string
	startedAt         *time.Time
	endedAt           *time.Time
	addedAtRevision   int
	droppedAtRevision int
	isNew             bool
	dropped           bool
	anchorPos         int
}

func cloneTime(t time.Time) *time.Time {
	cp := t
	return &cp
}

func ownerFromSnapshot(s StepSnapshot) *StepOwner {
	if s.OwnerID == "" && s.OwnerName == "" {
		return nil
	}
	return &StepOwner{
		ID:   s.OwnerID,
		Name: s.OwnerName,
		Role: s.OwnerRole,
	}
}

func applyTransition(st *trackedStep, snap StepSnapshot, ts time.Time) (newlyCompleted bool) {
	prevStatus := st.status
	st.text = strings.TrimSpace(snap.Text)
	st.status = snap.Status
	st.worked = snap.Worked
	if o := ownerFromSnapshot(snap); o != nil {
		st.owner = o
	}
	if snap.Note != "" {
		st.note = snap.Note
	}
	st.activeForm = snap.ActiveForm

	switch snap.Status {
	case StepInProgress:
		if st.startedAt == nil {
			st.startedAt = cloneTime(ts)
		}
		st.endedAt = nil
	case StepCompleted:
		if prevStatus != StepCompleted {
			newlyCompleted = true
		}
		if st.startedAt == nil {
			st.startedAt = cloneTime(ts)
		}
		if st.endedAt == nil {
			st.endedAt = cloneTime(ts)
		}
	case StepPending:
		if prevStatus == StepCompleted {
			st.endedAt = nil
		}
	}
	return newlyCompleted
}

var stopWords = map[string]struct{}{
	"the": {}, "and": {}, "for": {}, "from": {}, "with": {},
	"into": {}, "that": {}, "this": {}, "each": {}, "every": {},
	"all": {}, "are": {}, "was": {}, "will": {}, "then": {},
}

func contentWords(s string) map[string]struct{} {
	words := map[string]struct{}{}
	var cur strings.Builder
	flush := func() {
		if cur.Len() >= 3 {
			w := cur.String()
			if _, stop := stopWords[w]; !stop {
				words[w] = struct{}{}
			}
		}
		cur.Reset()
	}
	for _, r := range strings.ToLower(s) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			cur.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	return words
}

func sharesContentWord(a, b string) bool {
	wa := contentWords(a)
	if len(wa) == 0 {
		return false
	}
	for w := range contentWords(b) {
		if _, ok := wa[w]; ok {
			return true
		}
	}
	return false
}

func isRewording(prev *trackedStep, next StepSnapshot) bool {
	if prev.startedAt != nil {
		return true
	}
	return sharesContentWord(prev.text, next.Text)
}

// StepTimes computes per-step start/end timestamps, new/dropped lineage, and revision summaries
// from an ordered sequence of plan revisions.
func StepTimes(revs []Revision) StepTimesResult {
	if len(revs) == 0 {
		return StepTimesResult{}
	}

	var active []*trackedStep
	var dropped []*trackedStep
	summaries := make([]RevisionSummary, 0, len(revs))
	var explanation string
	lastRevNum := 0
	listStartedAt := cloneTime(revs[0].RecordedAt)
	planHasStarted := false

	initList := func(rev Revision, revNum int) {
		active = make([]*trackedStep, len(rev.Steps))
		dropped = nil
		summaries = summaries[:0]
		listStartedAt = cloneTime(rev.RecordedAt)
		planHasStarted = false
		for i, snap := range rev.Steps {
			st := &trackedStep{
				text:            strings.TrimSpace(snap.Text),
				status:          StepPending,
				addedAtRevision: revNum,
			}
			applyTransition(st, snap, rev.RecordedAt)
			if st.startedAt != nil {
				planHasStarted = true
			}
			active[i] = st
		}
		summaries = append(summaries, RevisionSummary{
			Revision:   revNum,
			RecordedAt: rev.RecordedAt,
			StepCount:  len(rev.Steps),
		})
	}

	for rIdx, rev := range revs {
		revNum := rev.Revision
		if revNum <= 0 {
			revNum = rIdx + 1
		}
		lastRevNum = revNum
		if rev.Explanation != "" {
			explanation = rev.Explanation
		}

		if rIdx == 0 {
			initList(rev, revNum)
			continue
		}

		prev := active
		prevMatched := make([]bool, len(prev))
		currMatched := make([]*trackedStep, len(rev.Steps))
		textMatches := 0

		// Pass 1: exact text match (trimmed, case preserved), preferring closest position.
		for j, snap := range rev.Steps {
			trimmed := strings.TrimSpace(snap.Text)
			bestIdx := -1
			bestDist := math.MaxInt
			for i, p := range prev {
				if prevMatched[i] || p.text != trimmed {
					continue
				}
				dist := i - j
				if dist < 0 {
					dist = -dist
				}
				if dist < bestDist {
					bestDist = dist
					bestIdx = i
				}
			}
			if bestIdx >= 0 {
				prevMatched[bestIdx] = true
				currMatched[j] = prev[bestIdx]
				textMatches++
			}
		}

		// Pass 1b: revive a previously dropped step if its exact text reappears.
		for j, snap := range rev.Steps {
			if currMatched[j] != nil {
				continue
			}
			trimmed := strings.TrimSpace(snap.Text)
			for dIdx, d := range dropped {
				if d.text != trimmed {
					continue
				}
				d.dropped = false
				d.droppedAtRevision = 0
				currMatched[j] = d
				dropped = append(dropped[:dIdx], dropped[dIdx+1:]...)
				textMatches++
				break
			}
		}

		// When no step of the new list matches the old list by text, start a fresh list:
		// no dropped rows from the old list, and the strip starts at the new list.
		if len(prev) > 0 && len(rev.Steps) > 0 && textMatches == 0 {
			initList(rev, revNum)
			continue
		}

		// Pass 2: match reworded steps at the same position inside this list's rewrites.
		for j, snap := range rev.Steps {
			if currMatched[j] != nil || j >= len(prev) || prevMatched[j] {
				continue
			}
			if isRewording(prev[j], snap) {
				prevMatched[j] = true
				currMatched[j] = prev[j]
			}
		}

		addedCount := 0
		droppedCount := 0
		var completedSteps []int
		startedBeforeRev := planHasStarted

		nextActive := make([]*trackedStep, len(rev.Steps))
		for j, snap := range rev.Steps {
			st := currMatched[j]
			if st == nil {
				st = &trackedStep{
					text:            strings.TrimSpace(snap.Text),
					status:          StepPending,
					addedAtRevision: revNum,
					isNew:           startedBeforeRev,
				}
				if startedBeforeRev {
					addedCount++
				}
			}
			if applyTransition(st, snap, rev.RecordedAt) {
				completedSteps = append(completedSteps, j+1)
			}
			if st.startedAt != nil {
				planHasStarted = true
			}
			nextActive[j] = st
		}

		for i, p := range prev {
			if prevMatched[i] {
				continue
			}
			p.dropped = true
			p.droppedAtRevision = revNum
			p.status = StepDropped
			p.anchorPos = i
			dropped = append(dropped, p)
			droppedCount++
		}

		active = nextActive
		summaries = append(summaries, RevisionSummary{
			Revision:       revNum,
			RecordedAt:     rev.RecordedAt,
			StepCount:      len(rev.Steps),
			Added:          addedCount,
			Dropped:        droppedCount,
			CompletedSteps: completedSteps,
		})
	}

	// Interleave dropped steps right after their anchor position so replaced steps appear
	// beside the new step that took their place.
	droppedAfter := map[int][]*trackedStep{}
	var trailingDropped []*trackedStep
	for _, d := range dropped {
		if d.anchorPos >= 0 && d.anchorPos < len(active) {
			droppedAfter[d.anchorPos] = append(droppedAfter[d.anchorPos], d)
		} else {
			trailingDropped = append(trailingDropped, d)
		}
	}

	out := make([]TimedStep, 0, len(active)+len(dropped))
	appendStep := func(st *trackedStep) {
		out = append(out, TimedStep{
			Index:             len(out) + 1,
			Text:              st.text,
			Status:            st.status,
			Worked:            st.worked,
			Owner:             st.owner,
			Note:              st.note,
			ActiveForm:        st.activeForm,
			StartedAt:         st.startedAt,
			EndedAt:           st.endedAt,
			AddedAtRevision:   st.addedAtRevision,
			DroppedAtRevision: st.droppedAtRevision,
			IsNew:             st.isNew,
			Dropped:           st.dropped,
		})
	}

	for i, st := range active {
		appendStep(st)
		for _, d := range droppedAfter[i] {
			appendStep(d)
		}
	}
	for _, d := range trailingDropped {
		appendStep(d)
	}

	return StepTimesResult{
		Steps:       out,
		Revisions:   summaries,
		Explanation: explanation,
		StartedAt:   listStartedAt,
		UpdatedAt:   cloneTime(revs[len(revs)-1].RecordedAt),
		Revision:    lastRevNum,
	}
}
