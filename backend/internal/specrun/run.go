package specrun

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/apierr"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// States of a run, its agents and its features.
const (
	StateRunning   = "running"
	StateFinished  = "finished"
	StateStopped   = "stopped"
	StateFailed    = "failed"
	StateKept      = "kept"
	StateDiscarded = "discarded"

	agentWorking = "working"
	agentDone    = "done"
	agentLost    = "lost"

	featureFound   = "found"
	featureTaken   = "taken"
	featureWritten = "written"
	featureFailed  = "failed"
)

const (
	checkEvery = time.Second
	usageEvery = 4 * time.Second
	// textEvery is how long pieces of text are held back to save them together.
	textEvery = 120 * time.Millisecond
	// aliveEvery and aliveFor: while an agent's turn runs, the app hears of it this often, until nothing at all has
	// come from the agent for so long that saying nothing is the honest thing.
	aliveEvery = 8 * time.Second
	aliveFor   = 3 * time.Minute
	// maxNudges is how often an agent that stops early is told to go on before it counts as lost.
	maxNudges = 2
	// maxLosses is how many agents may give up on a feature before the run does.
	maxLosses = 2
	// blindRetry is when to try again after a usage limit that does not say when it ends.
	blindRetry  = 10 * time.Minute
	mostSources = 8
)

type fields = map[string]any

type feature struct {
	store.SpecRunFeature
	// text is what the app has been shown of it.
	text string
	// mismatches counts writes whose rules did not fit the message.
	mismatches int
}

type agent struct {
	store.SpecRunAgent
	conversation string
	root         string
	message      *shortMessage
	messageID    string
	read         []string
	area         string
	turn         string
	booted       bool
	waiting      string
	retryAt      time.Time
	nudges       int
	progress     int
	progressAt   int
	signAt       time.Time
	eventAt      time.Time
	// opened and finished are the reads the app has heard of.
	opened, finished map[string]bool
}

func newAgent(rec store.SpecRunAgent) *agent {
	return &agent{SpecRunAgent: rec, opened: map[string]bool{}, finished: map[string]bool{}}
}

// run is one running run. Only its own goroutine touches it; everyone else goes through do.
type run struct {
	svc      *Service
	log      *slog.Logger
	rec      store.SpecRun
	features []*feature
	agents   []*agent
	outlined bool
	read     map[string]bool
	spawning int
	starts   int
	// shared says whether more agents can work in the first one's checkout.
	shared bool

	seq     int64
	pending []store.SpecRunEvent
	changed map[string]bool
	textDue bool
	tokens  int64
	cost    float64
	usageAt time.Time
	over    bool

	inbox chan func()
	done  chan struct{}
	queue queue
}

// queue holds what agents did until the run gets to it, in order and without a limit.
type queue struct {
	mu    sync.Mutex
	items []func()
	ready chan struct{}
}

// later runs fn on the run's goroutine without waiting for it.
func (r *run) later(fn func()) {
	r.queue.mu.Lock()
	r.queue.items = append(r.queue.items, fn)
	r.queue.mu.Unlock()
	select {
	case r.queue.ready <- struct{}{}:
	default:
	}
}

func (r *run) catchUp() {
	for !r.over {
		r.queue.mu.Lock()
		items := r.queue.items
		r.queue.items = nil
		r.queue.mu.Unlock()
		if len(items) == 0 {
			return
		}
		for _, fn := range items {
			fn()
		}
	}
}

func (r *run) loop(ctx context.Context) {
	defer close(r.done)
	tick := time.NewTicker(r.svc.checkEvery)
	defer tick.Stop()
	text := time.NewTimer(time.Hour)
	defer text.Stop()
	for !r.over {
		select {
		case <-ctx.Done():
			r.flush(context.WithoutCancel(ctx))
			return
		case <-r.queue.ready:
			r.catchUp()
		case fn := <-r.inbox:
			// What the agent did before it asked comes first.
			r.catchUp()
			fn()
		case <-tick.C:
			r.check(ctx)
		case <-text.C:
			r.textDue = false
			r.flush(ctx)
			continue
		}
		if r.onlyText() {
			if !r.textDue {
				r.textDue = true
				text.Reset(textEvery)
			}
			continue
		}
		r.flush(ctx)
	}
}

// do runs fn on the run's goroutine and waits for it. It reports whether the run was still going.
func (r *run) do(ctx context.Context, fn func()) bool {
	finished := make(chan struct{})
	select {
	case r.inbox <- func() { fn(); close(finished) }:
	case <-r.done:
		return false
	case <-ctx.Done():
		return false
	}
	select {
	case <-finished:
		return true
	case <-r.done:
		// The last thing a run does may be fn itself.
		select {
		case <-finished:
			return true
		default:
			return false
		}
	}
}

func (r *run) now() int64 { return r.svc.now().UnixMilli() }

func (r *run) emit(kind string, f fields) {
	at := r.now()
	if a := r.agentOf(f); a != nil {
		a.eventAt = r.svc.now()
	}
	if kind == "textWritten" && len(r.pending) > 0 {
		var last struct {
			Type      string `json:"type"`
			FeatureID string `json:"featureId"`
			Text      string `json:"text"`
			At        int64  `json:"at"`
		}
		if end := &r.pending[len(r.pending)-1]; json.Unmarshal(end.Event, &last) == nil && last.Type == kind && last.FeatureID == f["featureId"] {
			more, _ := f["text"].(string)
			f["text"] = last.Text + more
			end.Event = eventJSON(at, kind, f)
			return
		}
	}
	r.seq++
	r.pending = append(r.pending, store.SpecRunEvent{Seq: r.seq, Event: eventJSON(at, kind, f)})
}

func eventJSON(at int64, kind string, f fields) json.RawMessage {
	event := fields{"at": at, "type": kind}
	for k, v := range f {
		event[k] = v
	}
	raw, err := json.Marshal(event)
	if err != nil {
		panic(fmt.Sprintf("spec run event %s: %v", kind, err))
	}
	return raw
}

func (r *run) agentOf(f fields) *agent {
	if id, ok := f["agentId"].(string); ok {
		return r.agent(domain.SessionID(id))
	}
	if id, ok := f["featureId"].(string); ok {
		if x := r.feature(id); x != nil {
			return r.agent(x.SessionID)
		}
	}
	return nil
}

func (r *run) onlyText() bool {
	return len(r.pending) > 0 && len(r.changed) == 0 && !slices.ContainsFunc(r.pending, func(e store.SpecRunEvent) bool {
		return !strings.Contains(string(e.Event), `"type":"textWritten"`)
	})
}

// flush saves what happened since the last time and tells the app. What cannot be saved is kept for the next try.
func (r *run) flush(ctx context.Context) {
	if len(r.pending) == 0 && len(r.changed) == 0 {
		return
	}
	var features []store.SpecRunFeature
	for _, f := range r.features {
		if r.changed[f.FeatureID] {
			features = append(features, f.SpecRunFeature)
		}
	}
	if err := r.svc.store.SaveSpecRunProgress(ctx, r.rec.ID, features, r.pending); err != nil {
		r.log.WarnContext(ctx, "could not save the progress of a spec run", "run", r.rec.ID, "error", err)
		return
	}
	r.pending, r.changed = nil, map[string]bool{}
	r.svc.wake(r.rec.ID)
}

func (r *run) agent(id domain.SessionID) *agent {
	for _, a := range r.agents {
		if a.SessionID == id && id != "" {
			return a
		}
	}
	return nil
}

func (r *run) feature(id string) *feature {
	for _, f := range r.features {
		if f.FeatureID == id {
			return f
		}
	}
	return nil
}

// job is the feature an agent has been given and not written yet.
func (r *run) job(a *agent) *feature {
	for _, f := range r.features {
		if f.State == featureTaken && f.SessionID == a.SessionID {
			return f
		}
	}
	return nil
}

func (r *run) set(f *feature, state string, owner domain.SessionID) {
	f.State, f.SessionID = state, owner
	r.changed[f.FeatureID] = true
}

func (r *run) alive() []*agent {
	var out []*agent
	for _, a := range r.agents {
		if a.State != agentLost {
			out = append(out, a)
		}
	}
	return out
}

func (r *run) setAgent(ctx context.Context, a *agent, state string) {
	if a.State == state {
		return
	}
	a.State = state
	if err := r.svc.store.SetSpecRunAgentState(ctx, a.SessionID, state); err != nil {
		r.log.WarnContext(ctx, "could not save the state of a spec writer", "session", a.SessionID, "error", err)
	}
}

// next picks a feature for an agent: near what it just read, and away from where others work.
func (r *run) next(area string) *feature {
	busy := map[string]bool{}
	for _, f := range r.features {
		if f.State == featureTaken {
			busy[f.Area] = true
		}
	}
	var free, first *feature
	for _, f := range r.features {
		if f.State != featureFound {
			continue
		}
		if f.Area == area {
			return f
		}
		if free == nil && !busy[f.Area] {
			free = f
		}
		if first == nil {
			first = f
		}
	}
	if free != nil {
		return free
	}
	return first
}

// assign gives an agent its next feature and returns what to tell it, or an empty text when there is none.
func (r *run) assign(ctx context.Context, a *agent) string {
	f := r.next(a.area)
	if f == nil {
		r.setAgent(ctx, a, agentDone)
		return ""
	}
	r.setAgent(ctx, a, agentWorking)
	r.set(f, featureTaken, a.SessionID)
	a.area, a.read, a.nudges = f.Area, nil, 0
	return r.instructions(a, f)
}

func (r *run) instructions(a *agent, f *feature) string {
	if r.rec.Kind == KindReadable {
		if a != nil {
			r.sawRead(a, fileRead{path: f.RelPath, lines: excerpt(textToRead(f.Content))})
		}
		return readableAssignment(f)
	}
	return writeAssignment(f)
}

func (r *run) sawRead(a *agent, read fileRead) {
	a.progress++
	if read.failed {
		r.emit("fileSkipped", fields{"agentId": string(a.SessionID), "path": read.path})
		return
	}
	r.read[read.path] = true
	if !slices.Contains(a.read, read.path) {
		a.read = append(a.read, read.path)
	}
	r.emit("fileRead", fields{"agentId": string(a.SessionID), "path": read.path, "lines": append([]string{}, read.lines...)})
}

func (r *run) sawText(a *agent, itemID, delta string, settled bool) {
	a.signAt = r.svc.now()
	if a.messageID != itemID {
		a.messageID = itemID
		a.message = &shortMessage{
			wants: func(id string) bool {
				f := r.job(a)
				return f != nil && f.FeatureID == id
			},
			started: func(id string) { r.startWriting(a, r.feature(id)) },
			text: func(piece string) {
				if f := r.feature(a.message.featureID); f.State == featureTaken {
					r.write(a, f, piece)
				}
			},
		}
	}
	if settled {
		a.message.settle(delta)
	} else {
		a.message.feed(delta)
	}
}

func (r *run) startWriting(a *agent, f *feature) {
	f.text = ""
	sources := slices.Clone(a.read)
	for _, hint := range f.Hints {
		if r.read[hint] && !slices.Contains(sources, hint) {
			sources = append(sources, hint)
		}
	}
	// What it opened first is what it was told to read; what it opened last answered its questions.
	if len(sources) > mostSources {
		sources = append(sources[:mostSources-2:mostSources-2], sources[len(sources)-2:]...)
	}
	r.emit("writingStarted", fields{"featureId": f.FeatureID, "agentId": string(a.SessionID), "sources": append([]string{}, sources...)})
}

func (r *run) write(a *agent, f *feature, piece string) {
	a.progress++
	f.text += piece
	r.emit("textWritten", fields{"featureId": f.FeatureID, "text": piece})
}

// check looks at every agent, at the bill, and at whether the run is over.
func (r *run) check(ctx context.Context) {
	for _, a := range r.agents {
		if a.State != agentLost {
			r.checkAgent(ctx, a)
		}
	}
	if r.svc.now().Sub(r.usageAt) >= usageEvery {
		r.checkUsage(ctx)
	}
	r.staff(ctx)
	r.settle(ctx)
}

func (r *run) checkAgent(ctx context.Context, a *agent) {
	sess, found, err := r.svc.store.GetSpecRunSession(ctx, a.SessionID)
	if err != nil {
		return
	}
	if !found || sess.Terminated || sess.ProvisionState == string(domain.SessionProvisionFailed) {
		r.lose(ctx, a, sess.ProvisionError)
		return
	}
	a.root = sess.WorkspacePath
	if a.conversation != sess.ConversationID {
		a.conversation = sess.ConversationID
		r.svc.listen(a.conversation, r, a)
	}
	if a.conversation == "" {
		return
	}
	turn, found, err := r.svc.store.GetSpecRunTurn(ctx, a.conversation)
	if err != nil || !found || turn.State == domain.TurnStateQueued {
		return
	}
	if turn.State != domain.TurnStateRunning {
		if turn.ID != a.turn {
			a.turn = turn.ID
			r.turnEnded(ctx, a, turn)
		} else if !a.retryAt.IsZero() && r.svc.now().After(a.retryAt) {
			a.retryAt = time.Time{}
			r.nudge(ctx, a)
		}
		return
	}
	a.retryAt = time.Time{}
	id := string(a.SessionID)
	switch asking := sess.Activity == domain.ActivityWaitingInput || sess.Activity == domain.ActivityBlocked; {
	case asking && a.waiting != "you":
		a.waiting = "you"
		r.emit("agentWaiting", fields{"agentId": id, "reason": "you"})
	case asking:
	case a.waiting != "":
		a.waiting = ""
		r.emit("agentResumed", fields{"agentId": id})
	default:
		now := r.svc.now()
		if a.signAt.IsZero() {
			a.signAt = now
		}
		if now.Sub(a.eventAt) >= aliveEvery && now.Sub(a.signAt) < aliveFor {
			a.eventAt = now
			r.svc.tell(r.rec.ID, eventJSON(r.now(), "agentResumed", fields{"agentId": id}))
		}
	}
}

func (r *run) turnEnded(ctx context.Context, a *agent, turn store.SpecRunTurn) {
	limit := domain.ParseConversationUsageLimit(turn.Error, nil)
	if turn.State == domain.TurnStateFailed && (limit != nil || !turn.ResetsAt.IsZero()) {
		a.waiting = "limit"
		f := fields{"agentId": string(a.SessionID), "reason": "limit"}
		a.retryAt = r.svc.now().Add(blindRetry)
		if !turn.ResetsAt.IsZero() {
			f["until"] = turn.ResetsAt.UnixMilli()
			a.retryAt = turn.ResetsAt.Add(20 * time.Second)
			if turn.AutoResume {
				a.retryAt = turn.ResetsAt.Add(2 * time.Minute)
			}
		}
		r.emit("agentWaiting", f)
		return
	}
	if r.job(a) == nil && r.outlined {
		if text := r.assign(ctx, a); text != "" {
			r.send(ctx, a, text)
		}
		return
	}
	stoppedByUser := turn.State == domain.TurnStateInterrupted && !a.booted
	a.booted = false
	if a.progress > a.progressAt {
		a.nudges = 0
	}
	a.progressAt = a.progress
	if stoppedByUser || a.nudges >= maxNudges || turn.Failure != "" {
		r.lose(ctx, a, turn.Error)
		return
	}
	a.nudges++
	r.nudge(ctx, a)
}

// nudge tells an agent that stopped before it was done to go on.
func (r *run) nudge(ctx context.Context, a *agent) {
	if f := r.job(a); f != nil {
		r.send(ctx, a, "You stopped before "+f.FeatureID+" was written. Go on with it.\n\n"+r.instructions(nil, f))
		return
	}
	if !r.outlined {
		r.send(ctx, a, "You stopped before the features were listed. Go on, and call `spec_outline` with all of them.")
		return
	}
	if text := r.assign(ctx, a); text != "" {
		r.send(ctx, a, text)
	}
}

func (r *run) send(ctx context.Context, a *agent, text string) {
	go func() {
		if err := r.svc.sessions.Tell(ctx, a.SessionID, text); err != nil {
			r.log.WarnContext(ctx, "could not reach a spec writer", "session", a.SessionID, "error", err)
			r.do(ctx, func() { r.lose(ctx, a, err.Error()) })
		}
	}()
}

// lose gives up on an agent. What it was writing goes back in the queue.
func (r *run) lose(ctx context.Context, a *agent, reason string) {
	if a.State == agentLost || r.over {
		return
	}
	f := r.job(a)
	quiet := f == nil && r.outlined
	r.setAgent(ctx, a, agentLost)
	r.svc.unlisten(a.conversation)
	if f != nil {
		r.set(f, featureFound, "")
		f.text = ""
		f.Losses++
	}
	if !quiet {
		r.emit("agentLost", fields{"agentId": string(a.SessionID)})
	}
	if f != nil && f.Losses >= maxLosses {
		r.set(f, featureFailed, "")
		r.emit("featureFailed", fields{"featureId": f.FeatureID})
	}
	if reason = strings.TrimSpace(reason); reason != "" {
		r.rec.Error = reason
	}
	for _, other := range r.alive() {
		if r.job(other) != nil || !r.outlined || other.State != agentDone {
			continue
		}
		if text := r.assign(ctx, other); text != "" {
			r.send(ctx, other, text)
		}
	}
	r.settle(ctx)
}

// settle ends the run when everything is written, or when nobody is left to write.
func (r *run) settle(ctx context.Context) {
	if r.over || r.spawning > 0 {
		return
	}
	open := !r.outlined
	for _, f := range r.features {
		open = open || f.State == featureFound || f.State == featureTaken
	}
	switch {
	case !open:
		r.checkUsage(ctx)
		r.end(ctx, StateFinished, "")
	case len(r.alive()) == 0:
		message := r.rec.Error
		if message == "" {
			message = "The agents stopped before every feature was written."
		}
		r.end(ctx, StateFailed, message)
	}
}

func (r *run) end(ctx context.Context, state, message string) {
	for _, f := range r.features {
		if f.State == featureTaken {
			r.set(f, featureFound, "")
		}
	}
	f := fields{}
	if state == StateFailed {
		f["message"] = message
	}
	r.emit(state, f)
	r.over = true
	ctx = context.WithoutCancel(ctx)
	r.flush(ctx)
	if err := r.svc.store.SetSpecRunState(ctx, r.rec.ID, state, message, r.svc.now()); err != nil {
		r.log.ErrorContext(ctx, "could not save the end of a spec run", "run", r.rec.ID, "error", err)
	}
	for _, a := range r.agents {
		r.svc.unlisten(a.conversation)
	}
	r.svc.ended(r)
}

func (r *run) checkUsage(ctx context.Context) {
	r.usageAt = r.svc.now()
	ids := make([]domain.SessionID, 0, len(r.agents))
	for _, a := range r.agents {
		ids = append(ids, a.SessionID)
	}
	tokens, cost, known := r.svc.usage(ctx, r.rec.ProjectID, ids)
	// Two sources feed the numbers, and the smaller one may be read last.
	if tokens < r.tokens || (tokens == r.tokens && cost <= r.cost) {
		return
	}
	r.tokens, r.cost = tokens, max(cost, r.cost)
	f := fields{"tokens": tokens, "costUsd": nil}
	if known || r.cost > 0 {
		f["costUsd"] = r.cost
	}
	r.emit("usage", f)
}

// staff starts more agents for the features that have nobody, once the first one's checkout is there to share.
func (r *run) staff(ctx context.Context) {
	alive := r.alive()
	if r.over || !r.outlined || !r.shared || len(alive) == 0 || alive[0].root == "" || r.starts >= 2*r.rec.MaxAgents {
		return
	}
	waiting := 0
	for _, f := range r.features {
		if f.State == featureFound {
			waiting++
		}
	}
	want := min(r.rec.MaxAgents, 1+waiting/3)
	for n := len(alive) + r.spawning; n < want; n++ {
		r.spawn(ctx, alive[0].SessionID)
	}
}

// spawn starts one agent. With a feature waiting it is given that one, otherwise it lists the features.
func (r *run) spawn(ctx context.Context, join domain.SessionID) {
	in := WriterStart{RunID: r.rec.ID, ProjectID: r.rec.ProjectID, Harness: r.rec.Harness, Kind: r.rec.Kind, Join: join}
	r.starts++
	position := len(r.agents) + r.spawning
	var f *feature
	if r.outlined {
		if f = r.next(""); f == nil {
			return
		}
		r.set(f, featureTaken, domain.SessionID(fmt.Sprintf("starting-%d", position)))
		in.Prompt = joinPrompt(r.instructions(nil, f))
		if r.rec.Kind == KindReadable {
			in.Prompt = readablePrompt(r.instructions(nil, f))
		}
	} else {
		in.Prompt = outlinePrompt(r.svc.existing(ctx, r.rec.ProjectID))
	}
	in.Name = fmt.Sprintf("%s %d", harnessName(r.rec.Harness), position+1)
	r.spawning++
	go func() {
		id, err := r.svc.sessions.Start(ctx, in)
		if err == nil {
			err = r.svc.store.AddSpecRunAgent(ctx, store.SpecRunAgent{SessionID: id, RunID: r.rec.ID, Name: in.Name, Position: position})
		}
		if !r.do(ctx, func() { r.joined(ctx, id, in, position, f, err) }) && id != "" {
			// The run ended while the agent was starting.
			_ = r.svc.sessions.End(context.WithoutCancel(ctx), id)
		}
	}()
}

func (r *run) joined(ctx context.Context, id domain.SessionID, in WriterStart, position int, f *feature, err error) {
	r.spawning--
	if err != nil {
		r.log.WarnContext(ctx, "could not start a spec writer", "run", r.rec.ID, "error", err)
		if f != nil {
			r.set(f, featureFound, "")
		}
		r.rec.Error = err.Error()
		r.settle(ctx)
		return
	}
	a := newAgent(store.SpecRunAgent{SessionID: id, RunID: r.rec.ID, Name: in.Name, Position: position, State: agentWorking})
	r.agents = append(r.agents, a)
	r.emit("agentJoined", fields{"agentId": string(id), "name": in.Name})
	if f != nil {
		r.set(f, featureTaken, id)
		a.area = f.Area
		if r.rec.Kind == KindReadable {
			r.sawRead(a, fileRead{path: f.RelPath, lines: excerpt(textToRead(f.Content))})
		}
	}
	r.checkAgent(ctx, a)
}

func (r *run) outline(ctx context.Context, a *agent, list []OutlineFeature) (Answer, error) {
	if r.rec.Kind != KindWrite || r.outlined && a.Position != 0 {
		return Answer{}, apierr.Invalid("SPEC_RUN_NOT_YOURS", "The features are listed already. Go on with the one you were given.", nil)
	}
	known := map[string]bool{}
	for _, f := range r.features {
		known[strings.ToLower(f.Title)] = true
	}
	var fresh []specs.NewFeature
	var hints [][]string
	for _, f := range list {
		title := strings.Join(strings.Fields(f.Title), " ")
		if title == "" {
			return Answer{}, apierr.Invalid("SPEC_RUN_TITLE_MISSING", "Every feature needs a title", nil)
		}
		if len([]rune(title)) > 80 {
			return Answer{}, apierr.Invalid("SPEC_RUN_TITLE_LONG", fmt.Sprintf("%q is too long for a title. Use at most 80 letters.", title), nil)
		}
		if known[strings.ToLower(title)] {
			continue
		}
		known[strings.ToLower(title)] = true
		fresh = append(fresh, specs.NewFeature{Title: title, Area: f.Area})
		hints = append(hints, r.svc.filesInside(a.root, f.Files))
	}
	if len(r.features)+len(fresh) > maxFeatures {
		return Answer{}, apierr.Invalid("SPEC_RUN_TOO_MANY", fmt.Sprintf("List at most %d features. Join the ones that belong together.", maxFeatures), nil)
	}
	var taken []string
	for _, f := range r.features {
		taken = append(taken, f.RelPath)
	}
	if len(fresh) > 0 {
		reserved, err := r.svc.specs.ReserveFeatures(ctx, string(r.rec.ProjectID), fresh, taken)
		if err != nil {
			return Answer{}, err
		}
		for i, got := range reserved {
			f := &feature{SpecRunFeature: store.SpecRunFeature{
				RunID: r.rec.ID, FeatureID: got.FeatureID, Position: len(r.features), Title: fresh[i].Title,
				Area: got.Area, RelPath: got.RelPath, Hints: hints[i], State: featureFound,
			}}
			r.features = append(r.features, f)
			r.changed[f.FeatureID] = true
			r.emit("featureFound", fields{"featureId": f.FeatureID, "title": f.Title})
		}
	}
	r.outlined = true
	a.progress++
	if job := r.job(a); job != nil {
		return Answer{Next: r.instructions(nil, job)}, nil
	}
	answer := r.answer(ctx, a)
	r.staff(ctx)
	r.settle(ctx)
	return answer, nil
}

func (r *run) answer(ctx context.Context, a *agent) Answer {
	if text := r.assign(ctx, a); text != "" {
		return Answer{Next: text}
	}
	return Answer{Done: true, Next: doneText}
}

func (r *run) written(ctx context.Context, a *agent, in WriteInput, short specs.ShortVersion, found bool) (Answer, error) {
	f := r.job(a)
	if f == nil || f.FeatureID != strings.TrimSpace(in.FeatureID) {
		if f == nil {
			return r.answer(ctx, a), nil
		}
		return Answer{}, apierr.Invalid("SPEC_RUN_WRONG_FEATURE", fmt.Sprintf("Your feature is %s, not %s", f.FeatureID, in.FeatureID), nil)
	}
	content, short, err := r.compose(f, a, in, short, found)
	if err != nil {
		return Answer{}, err
	}
	// The app shows the text that is saved, also when it was not streamed or came out differently.
	if text := plainText(short); f.text != text {
		r.startWriting(a, f)
		r.write(a, f, text)
	}
	f.Content, f.Rules = content, ruleCount(short)
	r.set(f, featureWritten, a.SessionID)
	r.emit("featureWritten", fields{"featureId": f.FeatureID, "rules": f.Rules})
	a.progress++
	answer := r.answer(ctx, a)
	r.settle(ctx)
	return answer, nil
}

// compose builds the full text of a spec from the agent's message and its exact rules.
func (r *run) compose(f *feature, a *agent, in WriteInput, short specs.ShortVersion, found bool) (string, specs.ShortVersion, error) {
	invalid := func(format string, args ...any) (string, specs.ShortVersion, error) {
		return "", short, apierr.Invalid("SPEC_RUN_RULES", fmt.Sprintf(format, args...), nil)
	}
	if r.rec.Kind == KindReadable {
		if !found {
			return invalid("There is no message for %s yet. Write it first, starting with a line that says only %s.", f.FeatureID, f.FeatureID)
		}
		content, err := specs.WithShort(f.Content, short)
		if err != nil {
			return invalid("The short version does not fit %s: %v. Write the message again, with every rule exactly once.", f.FeatureID, err)
		}
		return content, short, nil
	}

	var rules []specs.RuleInput
	for _, rule := range in.Rules {
		if strings.TrimSpace(rule.Text) == "" {
			continue
		}
		rule.Files = r.svc.filesInside(a.root, rule.Files)
		rules = append(rules, rule)
	}
	if len(rules) == 0 {
		return invalid("%s needs at least one rule", f.FeatureID)
	}
	if found && ruleCount(short) != len(rules) {
		f.mismatches++
		if f.mismatches == 1 {
			return invalid("Your message for %s has %d rules, but you sent %d. Send one exact rule for each line of the message, in the same order.", f.FeatureID, ruleCount(short), len(rules))
		}
		found = false
	}
	if !found && f.mismatches == 0 {
		f.mismatches++
		return invalid("There is no message for %s yet. Write it first, starting with a line that says only %s, then send the rules again.", f.FeatureID, f.FeatureID)
	}
	if !found {
		short = specs.ShortVersion{Summary: short.Summary, Parts: []specs.ShortPart{{}}}
		for _, rule := range rules {
			short.Parts[0].Rules = append(short.Parts[0].Rules, specs.ShortRule{Text: specs.FirstSentence(rule.Text)})
		}
	}
	if strings.TrimSpace(short.Summary) == "" {
		short.Summary = specs.FirstSentence(in.Why)
	}
	if strings.TrimSpace(short.Summary) == "" {
		short.Summary = f.Title
	}
	doc := &specs.SpecDoc{
		ID: f.FeatureID, Title: f.Title, Status: specs.StatusShipped,
		Why: strings.TrimSpace(in.Why), NotInFeature: strings.TrimSpace(in.NotInFeature),
	}
	n := 0
	for i := range short.Parts {
		for j := range short.Parts[i].Rules {
			id := specs.FormatRequirementID(n + 1)
			short.Parts[i].Rules[j].ID = id
			doc.Requirements = append(doc.Requirements, specs.Requirement{ID: id, Text: specs.RuleText(rules[n])})
			n++
		}
	}
	content, err := specs.WithShort(specs.Format(doc), short)
	if err != nil {
		return invalid("%s cannot be saved like this: %v", f.FeatureID, err)
	}
	return content, short, nil
}

func harnessName(h domain.AgentHarness) string {
	if h == domain.HarnessCodex {
		return "Codex"
	}
	return "Claude"
}
