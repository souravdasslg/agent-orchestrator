package planviz

import (
	"math"
	"strings"
	"time"
	"unicode"
)

// StepsEqual reports whether two step snapshots have the same IDs, trimmed texts, statuses, and owners.
func StepsEqual(a, b []StepSnapshot) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].ID != b[i].ID {
			return false
		}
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

type trackedStep struct {
	id                string
	text              string
	status            StepStatus
	worked            bool
	owner             *MemberFace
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

func ownerFromSnapshot(s StepSnapshot) *MemberFace {
	if s.OwnerID == "" && s.OwnerName == "" {
		return nil
	}
	return &MemberFace{
		ID:   s.OwnerID,
		Name: s.OwnerName,
		Role: s.OwnerRole,
	}
}

// advanceTimes applies a status transition at ts and returns updated startedAt/endedAt
// pointers plus whether the step newly transitioned to completed.
func advanceTimes(prev, next StepStatus, startedAt, endedAt *time.Time, ts time.Time) (*time.Time, *time.Time, bool) {
	newlyCompleted := false
	switch next {
	case StepInProgress:
		if startedAt == nil {
			startedAt = cloneTime(ts)
		}
		endedAt = nil
	case StepCompleted:
		if prev != StepCompleted {
			newlyCompleted = true
		}
		if startedAt == nil {
			startedAt = cloneTime(ts)
		}
		if endedAt == nil {
			endedAt = cloneTime(ts)
		}
	case StepPending:
		if prev == StepCompleted {
			endedAt = nil
		}
	}
	return startedAt, endedAt, newlyCompleted
}

type stepTally struct {
	Done          int
	Total         int
	Current       string
	Next          string
	HasInProgress bool
	StepStates    []StepStatus
}

// tallySteps computes done/total counts, current active step label, and non-dropped step states.
func tallySteps(steps []TimedStep) stepTally {
	t := stepTally{StepStates: make([]StepStatus, 0, len(steps))}
	for _, st := range steps {
		if st.Dropped || st.Status == StepDropped {
			continue
		}
		t.Total++
		t.StepStates = append(t.StepStates, st.Status)
		switch st.Status {
		case StepCompleted:
			t.Done++
		case StepPending:
			if t.Next == "" {
				t.Next = strings.TrimSpace(st.Text)
			}
		case StepInProgress:
			t.HasInProgress = true
			if t.Current == "" {
				if strings.TrimSpace(st.ActiveForm) != "" {
					t.Current = strings.TrimSpace(st.ActiveForm)
				} else {
					t.Current = strings.TrimSpace(st.Text)
				}
			}
		}
	}
	return t
}

func tallySnapshots(steps []StepSnapshot) stepTally {
	t := stepTally{StepStates: make([]StepStatus, 0, len(steps))}
	for _, st := range steps {
		if st.Status == StepDropped {
			continue
		}
		t.Total++
		t.StepStates = append(t.StepStates, st.Status)
		switch st.Status {
		case StepCompleted:
			t.Done++
		case StepPending:
			if t.Next == "" {
				t.Next = strings.TrimSpace(st.Text)
			}
		case StepInProgress:
			t.HasInProgress = true
			if t.Current == "" {
				t.Current = strings.TrimSpace(st.Text)
			}
		}
	}
	return t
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
	st.startedAt, st.endedAt, newlyCompleted = advanceTimes(prevStatus, snap.Status, st.startedAt, st.endedAt, ts)
	return newlyCompleted
}

var stopWords = map[string]struct{}{
	"the": {}, "and": {}, "for": {}, "from": {}, "with": {},
	"into": {}, "that": {}, "this": {}, "each": {}, "every": {},
	"all": {}, "are": {}, "was": {}, "will": {}, "then": {},
	"add": {}, "fix": {}, "run": {}, "set": {}, "get": {},
	"use": {}, "new": {}, "try": {}, "make": {}, "check": {},
	"update": {}, "write": {}, "build": {}, "read": {}, "create": {},
	"remove": {}, "delete": {}, "move": {}, "clean": {},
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
				id:              snap.ID,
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
		directMatches := 0

		// Pass 0: match by stable step ID first (used by crew tasks so renames keep timing).
		for j, snap := range rev.Steps {
			if snap.ID == "" {
				continue
			}
			for i, p := range prev {
				if prevMatched[i] || p.id == "" || p.id != snap.ID {
					continue
				}
				prevMatched[i] = true
				currMatched[j] = p
				directMatches++
				break
			}
			if currMatched[j] != nil {
				continue
			}
			for dIdx, d := range dropped {
				if d.id == "" || d.id != snap.ID {
					continue
				}
				d.dropped = false
				d.droppedAtRevision = 0
				currMatched[j] = d
				dropped = append(dropped[:dIdx], dropped[dIdx+1:]...)
				directMatches++
				break
			}
		}

		// Pass 1: exact text match (trimmed, case preserved) for steps without stable IDs.
		for j, snap := range rev.Steps {
			if currMatched[j] != nil || snap.ID != "" {
				continue
			}
			trimmed := strings.TrimSpace(snap.Text)
			bestIdx := -1
			bestDist := math.MaxInt
			for i, p := range prev {
				if prevMatched[i] || p.id != "" || p.text != trimmed {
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
				directMatches++
			}
		}

		// Pass 1b: revive a previously dropped ID-less step if its exact text reappears.
		for j, snap := range rev.Steps {
			if currMatched[j] != nil || snap.ID != "" {
				continue
			}
			trimmed := strings.TrimSpace(snap.Text)
			for dIdx, d := range dropped {
				if d.id != "" || d.text != trimmed {
					continue
				}
				d.dropped = false
				d.droppedAtRevision = 0
				currMatched[j] = d
				dropped = append(dropped[:dIdx], dropped[dIdx+1:]...)
				directMatches++
				break
			}
		}

		// When no step of the new list matches the old list by ID or text, start a fresh list:
		// no dropped rows from the old list, and the strip starts at the new list.
		if len(prev) > 0 && len(rev.Steps) > 0 && directMatches == 0 {
			initList(rev, revNum)
			continue
		}

		// Pass 2: match reworded ID-less steps at the same position inside this list's rewrites.
		for j, snap := range rev.Steps {
			if currMatched[j] != nil || snap.ID != "" || j >= len(prev) || prevMatched[j] || prev[j].id != "" {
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
					id:              snap.ID,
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
			TaskID:            st.id,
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
