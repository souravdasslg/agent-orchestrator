package planviz

import (
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

func crewTaskStatus(state domain.CrewTaskState) StepStatus {
	switch state {
	case domain.CrewTaskInProgress:
		return StepInProgress
	case domain.CrewTaskDone:
		return StepCompleted
	default:
		return StepPending
	}
}

// CrewStepSnapshots builds revision step snapshots from a crew job's current tasks
// (or its plan steps when no tasks exist yet).
func CrewStepSnapshots(job domain.CrewJob, members []domain.CrewMember) []StepSnapshot {
	byID := make(map[string]domain.CrewMember, len(members))
	for _, m := range members {
		byID[m.ID] = m
	}

	if len(job.Tasks) > 0 {
		tasks := make([]domain.CrewTask, len(job.Tasks))
		copy(tasks, job.Tasks)
		slices.SortStableFunc(tasks, func(a, b domain.CrewTask) int {
			if a.Position != b.Position {
				return a.Position - b.Position
			}
			return strings.Compare(a.ID, b.ID)
		})
		superseded := supersededTasks(job)
		out := make([]StepSnapshot, 0, len(tasks))
		for _, t := range tasks {
			if superseded[t.ID] {
				continue
			}
			snap := StepSnapshot{
				ID:     t.ID,
				Text:   t.Title,
				Status: crewTaskStatus(t.State),
			}
			if m, ok := byID[t.AssigneeID]; ok {
				snap.OwnerID = m.ID
				snap.OwnerName = m.Name
				snap.OwnerRole = string(m.Role)
			} else if t.AssigneeID != "" {
				snap.OwnerID = t.AssigneeID
				snap.OwnerName = t.AssigneeID
			}
			out = append(out, snap)
		}
		return out
	}

	if job.Plan != nil && len(job.Plan.Steps) > 0 {
		out := make([]StepSnapshot, 0, len(job.Plan.Steps))
		for _, text := range job.Plan.Steps {
			out = append(out, StepSnapshot{
				Text:   text,
				Status: StepPending,
			})
		}
		return out
	}
	return nil
}

func memberFace(m domain.CrewMember) MemberFace {
	return MemberFace{ID: m.ID, Name: m.Name, Role: string(m.Role), Look: m.Look}
}

// faceOf is the face of a member, or one with only the id when the crew no longer has that member.
func faceOf(members []domain.CrewMember, id string) MemberFace {
	if m, ok := domain.CrewMemberByID(members, id); ok {
		return memberFace(m)
	}
	return MemberFace{ID: id, Name: id}
}

// BuildCrewPlan assembles a full PlanDetail for a crew job from its durable state,
// roster members, room messages, and recorded plan revisions.
func BuildCrewPlan(
	job domain.CrewJob,
	projectName string,
	members []domain.CrewMember,
	messages []domain.CrewRoomMessage,
	revisions []Revision,
) PlanDetail {
	byID := make(map[string]domain.CrewMember, len(members))
	for _, m := range members {
		byID[m.ID] = m
	}

	standbyByMember := make(map[string]bool, len(job.Seats))
	faces := make([]MemberFace, 0, len(job.Seats))
	seenFaces := map[string]bool{}
	for _, seat := range job.Seats {
		if seat.Standby {
			standbyByMember[seat.MemberID] = true
		}
		if !seenFaces[seat.MemberID] {
			seenFaces[seat.MemberID] = true
			faces = append(faces, faceOf(members, seat.MemberID))
		}
	}

	// Build timed steps from revisions, falling back to current job snapshot.
	currentSnaps := CrewStepSnapshots(job, members)
	revs := revisions
	if len(revs) == 0 && len(currentSnaps) > 0 {
		ts := job.UpdatedAt
		if job.Plan != nil && job.Plan.ApprovedAt != nil {
			ts = *job.Plan.ApprovedAt
		}
		if ts.IsZero() {
			ts = job.CreatedAt
		}
		explanation := ""
		if job.Plan != nil {
			explanation = job.Plan.Summary
		}
		revs = singleRevision(ts, explanation, currentSnaps)
	}

	// Tasks can change without a recorded revision, so the job itself has the last word.
	if n := len(revs); n > 0 && len(currentSnaps) > 0 && stepsDigest(revs[n-1].Steps) != stepsDigest(currentSnaps) {
		at := job.UpdatedAt
		if at.Before(revs[n-1].RecordedAt) {
			at = revs[n-1].RecordedAt
		}
		revs = append(slices.Clone(revs), Revision{Revision: revs[n-1].Revision + 1, RecordedAt: at, Steps: currentSnaps})
	}

	timed := StepTimes(revs)
	// Attach look, pen holder, next owner, and standby notes onto steps.
	for i := range timed.Steps {
		st := &timed.Steps[i]
		if st.Owner != nil {
			if m, ok := byID[st.Owner.ID]; ok {
				st.Owner.Name = m.Name
				st.Owner.Role = string(m.Role)
				st.Owner.Look = m.Look
			}
			if job.Pen != "" && st.Owner.ID == job.Pen && st.Status == StepInProgress {
				st.PenHolder = true
			}
			if standbyByMember[st.Owner.ID] && st.Status == StepPending {
				st.StandbyNote = st.Owner.Name + " is called at the end"
			}
		}
	}
	for i := range timed.Steps {
		if timed.Steps[i].Status != StepInProgress {
			continue
		}
		for j := i + 1; j < len(timed.Steps); j++ {
			if !timed.Steps[j].Dropped && timed.Steps[j].Owner != nil {
				ownerCopy := *timed.Steps[j].Owner
				timed.Steps[i].NextOwner = &ownerCopy
				break
			}
		}
	}

	// Map handoff room messages to step boundaries.
	var handoffs []PlanHandoff
	var penSince *time.Time
	for _, msg := range messages {
		if msg.Kind != domain.CrewMessageHandoff || msg.AuthorID == "" || msg.HandoffToID == "" {
			continue
		}
		if job.Pen != "" && msg.HandoffToID == job.Pen {
			ts := msg.CreatedAt
			penSince = &ts
		}
		afterIdx := findHandoffBoundary(timed.Steps, msg.AuthorID, msg.HandoffToID)
		handoffs = append(handoffs, PlanHandoff{
			AfterStepIndex: afterIdx,
			From:           faceOf(members, msg.AuthorID),
			To:             faceOf(members, msg.HandoffToID),
			At:             msg.CreatedAt,
			Note:           strings.TrimSpace(msg.Text),
		})
	}

	var pen *PenHolder
	if job.Pen != "" {
		f := faceOf(members, job.Pen)
		since := penSince
		if since == nil && job.Plan != nil && job.Plan.ApprovedAt != nil {
			ts := *job.Plan.ApprovedAt
			since = &ts
		}
		pen = &PenHolder{
			MemberFace: f,
			Since:      since,
		}
	}

	// Latest member room note (preferring current step's owner, else latest member post).
	var roomNote *RoomNote
	activeOwner := ""
	for _, st := range timed.Steps {
		if st.Status == StepInProgress && st.Owner != nil {
			activeOwner = st.Owner.ID
			break
		}
	}
	for i := len(messages) - 1; i >= 0; i-- {
		msg := messages[i]
		if msg.AuthorKind != domain.CrewAuthorMember || msg.AuthorID == "" {
			continue
		}
		if msg.Kind != domain.CrewMessagePost && msg.Kind != domain.CrewMessageHandoff {
			continue
		}
		if activeOwner != "" && msg.AuthorID == activeOwner {
			roomNote = &RoomNote{Author: faceOf(members, msg.AuthorID), Text: msg.Text, At: msg.CreatedAt}
			break
		}
		if roomNote == nil {
			roomNote = &RoomNote{Author: faceOf(members, msg.AuthorID), Text: msg.Text, At: msg.CreatedAt}
		}
	}

	tally := tallySteps(timed.Steps)
	done, total, currentText, stepStates := tally.Done, tally.Total, tally.Current, tally.StepStates

	state := crewPlanState(job.Phase, done, total)
	startedAt := timed.StartedAt
	if startedAt == nil && !job.CreatedAt.IsZero() {
		ts := job.CreatedAt
		startedAt = &ts
	}
	updatedAt := timed.UpdatedAt
	if updatedAt == nil && !job.UpdatedAt.IsZero() {
		ts := job.UpdatedAt
		updatedAt = &ts
	}

	var approvedAt *time.Time
	explanation := timed.Explanation
	proposalText := ""
	if job.Plan != nil {
		if job.Plan.ApprovedAt != nil {
			ts := *job.Plan.ApprovedAt
			approvedAt = &ts
		}
		if explanation == "" {
			explanation = job.Plan.Summary
		}
		if state == StateWaiting {
			proposalText = job.Plan.Summary
		}
	}

	return PlanDetail{
		PlanSummary: PlanSummary{
			ID:          CrewPlanID(job.ID),
			Source:      SourceCrew,
			Title:       job.Title,
			ProjectID:   string(job.ProjectID),
			ProjectName: projectName,
			JobID:       job.ID,
			State:       state,
			Current:     currentText,
			Next:        tally.Next,
			Done:        done,
			Total:       total,
			StartedAt:   startedAt,
			UpdatedAt:   updatedAt,
			Faces:       faces,
			Pen:         pen,
			StepStates:  stepStates,
		},
		Explanation:  explanation,
		ProposalText: proposalText,
		ApprovedAt:   approvedAt,
		Steps:        timed.Steps,
		Handoffs:     handoffs,
		RoomNote:     roomNote,
		Revision:     timed.Revision,
		Revisions:    timed.Revisions,
	}
}

func crewPlanState(phase domain.CrewJobPhase, done, total int) PlanState {
	switch phase {
	case domain.CrewJobPhaseAwaitingApproval:
		return StateWaiting
	case domain.CrewJobPhaseDone, domain.CrewJobPhaseCancelled:
		return StateFinished
	case domain.CrewJobPhaseRunning:
		if total > 0 && done == total {
			return StateFinished
		}
		return StateRunning
	default:
		return StateIdle
	}
}

func findHandoffBoundary(steps []TimedStep, fromID, toID string) int {
	// Prefer an exact adjacent owner transition fromID -> toID.
	for i := 0; i+1 < len(steps); i++ {
		if steps[i].Dropped || steps[i+1].Dropped {
			continue
		}
		if steps[i].Owner != nil && steps[i+1].Owner != nil &&
			steps[i].Owner.ID == fromID && steps[i+1].Owner.ID == toID {
			return steps[i].Index
		}
	}
	// Fallback: place after the last step owned by fromID, or before the first step owned by toID.
	for i := len(steps) - 1; i >= 0; i-- {
		if !steps[i].Dropped && steps[i].Owner != nil && steps[i].Owner.ID == fromID {
			return steps[i].Index
		}
	}
	for i := 0; i < len(steps); i++ {
		if !steps[i].Dropped && steps[i].Owner != nil && steps[i].Owner.ID == toID && i > 0 {
			return steps[i-1].Index
		}
	}
	if len(steps) > 0 {
		return steps[0].Index
	}
	return 0
}
