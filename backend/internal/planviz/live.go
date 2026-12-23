// Fork addition (Plans): ties a plan to the agent that works on it: is it really working, which crew job is it part of, and what does its own task list say.
package planviz

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

const (
	// ClaudeWorkingWindow is how recently an outside task list or plan file must have changed to count as being worked on.
	ClaudeWorkingWindow = 5 * time.Minute
	// crewHandoverGrace keeps a crew job running while one member stops and the next is woken.
	crewHandoverGrace = 45 * time.Second
)

func sessionWorking(sess domain.SessionRecord, turnOpen bool) bool {
	if sess.IsTerminated {
		return false
	}
	switch sess.Activity.State {
	case domain.ActivityActive:
		return true
	case domain.ActivityExited, domain.ActivityWaitingInput, domain.ActivityBlocked:
		return false
	default:
		return turnOpen
	}
}

type sessionPlanFacts struct {
	waiting    bool
	done       int
	total      int
	hasPlan    bool
	spansTurns bool
	turnOpen   bool
}

func sessionPlanState(sess domain.SessionRecord, f sessionPlanFacts) PlanState {
	switch {
	case f.waiting:
		return StateWaiting
	case f.total > 0 && f.done == f.total:
		return StateFinished
	case f.hasPlan && !f.spansTurns && !f.turnOpen:
		return StateFinished
	case sessionWorking(sess, f.turnOpen):
		return StateRunning
	default:
		return StateIdle
	}
}

type turnEnds map[domain.SessionID]time.Time

// lastActive is when the agent last did something: now-ish while it works, else the end of its last turn.
func (ends turnEnds) lastActive(sess domain.SessionRecord) *time.Time {
	if at, ok := ends[sess.ID]; ok && !sessionWorking(sess, false) {
		return cloneTime(at)
	}
	if sess.Activity.LastActivityAt.IsZero() {
		return nil
	}
	return cloneTime(sess.Activity.LastActivityAt)
}

// crewSeatOf is the place of a session in a crew job.
type crewSeatOf struct {
	job    domain.CrewJob
	member MemberFace
}

func seatsBySession(jobs []domain.CrewJob, members []domain.CrewMember, into map[domain.SessionID]crewSeatOf) {
	for _, job := range jobs {
		for _, seat := range job.Seats {
			if seat.SessionID == "" {
				continue
			}
			if known, taken := into[seat.SessionID]; taken && domain.IsOpenCrewJob(known.job.Phase) {
				continue
			}
			face := MemberFace{ID: seat.MemberID, Name: seat.MemberID}
			if m, ok := domain.CrewMemberByID(members, seat.MemberID); ok {
				face = MemberFace{ID: m.ID, Name: m.Name, Role: string(m.Role), Look: m.Look}
			}
			into[seat.SessionID] = crewSeatOf{job: job, member: face}
		}
	}
}

// settleCrewState corrects the state of a crew job's plan by what its members are doing.
func (s *Service) settleCrewState(plan *PlanSummary, job domain.CrewJob, sessions map[domain.SessionID]domain.SessionRecord, ends turnEnds) {
	working := false
	for _, seat := range job.Seats {
		sess, ok := sessions[seat.SessionID]
		if !ok {
			continue
		}
		if at := ends.lastActive(sess); at != nil && (plan.LastActiveAt == nil || at.After(*plan.LastActiveAt)) {
			plan.LastActiveAt = at
		}
		if sessionWorking(sess, false) {
			working = true
		}
	}
	if !working && plan.LastActiveAt != nil && s.now().Sub(*plan.LastActiveAt) < crewHandoverGrace {
		working = true
	}
	if job.PausedAt != nil {
		working = false
	}
	switch {
	case plan.State == StateRunning && !working:
		plan.State = StateIdle
	case plan.State == StateIdle && working && domain.IsOpenCrewJob(job.Phase):
		plan.State = StateRunning
	}
}

func (s *Service) settleSessionState(plan *PlanSummary, sess domain.SessionRecord, ends turnEnds) {
	plan.LastActiveAt = ends.lastActive(sess)
	if plan.State == StateRunning && !sessionWorking(sess, false) {
		plan.State = StateIdle
	}
}

// supersededTasks finds tasks left from an earlier version of a crew plan: not in the approved plan, and a rewording of a step that is.
func supersededTasks(job domain.CrewJob) map[string]bool {
	if job.Plan == nil || len(job.Plan.Steps) == 0 {
		return nil
	}
	planned := make(map[string]map[string]struct{}, len(job.Plan.Steps))
	for _, step := range job.Plan.Steps {
		planned[strings.TrimSpace(step)] = contentWords(step)
	}
	inPlan := map[string]bool{}
	for _, task := range job.Tasks {
		if _, ok := planned[strings.TrimSpace(task.Title)]; ok {
			inPlan[strings.TrimSpace(task.Title)] = true
		}
	}
	out := map[string]bool{}
	for _, task := range job.Tasks {
		title := strings.TrimSpace(task.Title)
		if inPlan[title] {
			continue
		}
		words := contentWords(title)
		for step, stepWords := range planned {
			if inPlan[step] && (mostlySameWords(words, stepWords) || sameOpening(title, step)) {
				out[task.ID] = true
				break
			}
		}
	}
	return out
}

func mostlySameWords(a, b map[string]struct{}) bool {
	if len(a) < 4 || len(b) < 4 {
		return false
	}
	shared := 0
	for w := range a {
		if _, ok := b[w]; ok {
			shared++
		}
	}
	return shared*10 >= 6*(len(a)+len(b)-shared)
}

// sameOpening reports whether both texts start with the same five words.
func sameOpening(a, b string) bool {
	const words = 5
	wa, wb := strings.Fields(strings.ToLower(a)), strings.Fields(strings.ToLower(b))
	return len(wa) >= words && len(wb) >= words && slices.Equal(wa[:words], wb[:words])
}

type ownTaskList struct {
	newest time.Time
	files  int
	detail PlanDetail
}

// ownTasks reads the task list Claude Code keeps for one of our own sessions. It needs no watcher: every change also reaches the recorder.
func (s *Service) ownTasks(sess domain.SessionRecord) (PlanDetail, bool) {
	if s.claude == nil || !s.claude.enabled {
		return PlanDetail{}, false
	}
	for _, id := range nativeSessionIDs(sess) {
		dir := filepath.Join(s.claude.root, "tasks", id)
		if !isDirNonSymlink(dir) {
			continue
		}
		newest, ok := newestTaskJSONModTime(dir)
		if !ok {
			continue
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		s.ownTasksMu.Lock()
		cached, hit := s.ownTaskLists[id]
		s.ownTasksMu.Unlock()
		if hit && cached.newest.Equal(newest) && cached.files == len(entries) {
			return cached.detail, true
		}
		budget := MaxClaudeFilesPerScan
		detail, ok := buildClaudeTaskPlan(id, dir, "", s.now(), &budget, nil, nil, nil, true)
		if !ok || detail.Total == 0 {
			continue
		}
		s.ownTasksMu.Lock()
		s.ownTaskLists[id] = ownTaskList{newest: newest, files: len(entries), detail: detail}
		s.ownTasksMu.Unlock()
		return detail, true
	}
	return PlanDetail{}, false
}

func nativeSessionIDs(sess domain.SessionRecord) []string {
	var out []string
	for _, raw := range []string{sess.Metadata.ProviderConversationID, sess.Metadata.AgentSessionID} {
		id := strings.TrimSpace(raw)
		if id == "" || id == "." || id == ".." || sanitizePlanSegment(id) != id || (len(out) > 0 && out[0] == id) {
			continue
		}
		out = append(out, id)
	}
	return out
}

// overlaySteps puts the agent's own task list in place of the recorded steps, keeping the times the recorder saw.
func overlaySteps(recorded, tasks []TimedStep) []TimedStep {
	seen := make(map[string]TimedStep, len(recorded))
	for _, st := range recorded {
		if st.StartedAt != nil {
			seen[st.Text] = st
		}
	}
	out := make([]TimedStep, len(tasks))
	for i, st := range tasks {
		if known, ok := seen[st.Text]; ok {
			st.StartedAt = known.StartedAt
			if st.Status == StepCompleted {
				st.EndedAt = known.EndedAt
			}
		}
		out[i] = st
	}
	return out
}

// watchSessionActivity tells open Plans views when an agent with a plan starts or stops working.
func (s *Service) watchSessionActivity(ev cdc.Event) {
	var payload struct {
		Activity string `json:"activity"`
	}
	if ev.SessionID == "" || json.Unmarshal(ev.Payload, &payload) != nil || payload.Activity == "" {
		return
	}
	s.liveMu.Lock()
	job, listed := s.listedSessions[ev.SessionID]
	changed := s.sessionActivity[ev.SessionID] != payload.Activity
	s.sessionActivity[ev.SessionID] = payload.Activity
	s.liveMu.Unlock()
	if !listed || !changed {
		return
	}
	s.hub.Notify(SessionPlanID(domain.SessionID(ev.SessionID)))
	if job != "" {
		s.hub.NotifyDelayed(CrewPlanID(job), crewHandoverGrace+time.Second)
	}
}

func (s *Service) turnEnds(ctx context.Context) turnEnds {
	ends, err := s.store.ListLatestTurnEnds(ctx)
	if err != nil {
		return nil
	}
	return ends
}

func (s *Service) rememberListed(listed map[string]string) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	for id, job := range listed {
		s.listedSessions[id] = job
	}
}

func (s *Service) settleDetailState(ctx context.Context, plan *PlanSummary, jobID string, sessionID domain.SessionID) {
	ends := s.turnEnds(ctx)
	if jobID != "" {
		job, found, err := s.store.GetCrewJob(ctx, jobID)
		if err != nil || !found {
			return
		}
		sessions := make(map[domain.SessionID]domain.SessionRecord, len(job.Seats))
		for _, seat := range job.Seats {
			if seat.SessionID == "" {
				continue
			}
			if sess, ok, err := s.store.GetSession(ctx, seat.SessionID); err == nil && ok {
				sessions[seat.SessionID] = sess
			}
		}
		s.settleCrewState(plan, job, sessions, ends)
		return
	}
	if sess, ok, err := s.store.GetSession(ctx, sessionID); err == nil && ok {
		s.settleSessionState(plan, sess, ends)
	}
}

func (s *Service) sessionOfTaskList(ctx context.Context, planID string) (domain.SessionRecord, bool) {
	listID, ok := strings.CutPrefix(planID, "ctasks.")
	if !ok || s.store == nil {
		return domain.SessionRecord{}, false
	}
	sessions, err := s.store.ListAllSessions(ctx)
	if err != nil {
		return domain.SessionRecord{}, false
	}
	for _, sess := range sessions {
		for _, id := range nativeSessionIDs(sess) {
			if id == listID && !sess.IsTerminated {
				return sess, true
			}
		}
	}
	return domain.SessionRecord{}, false
}
