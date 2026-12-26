// Fork addition (Crew). Per-launch desktop approval secret passed from Electron
// main over the inherited stdin pipe (never an env var or file), kept in memory
// only and never passed to any child session.
package daemon

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"strings"

	"github.com/aoagents/agent-orchestrator/backend/internal/browserruntime"
	"github.com/aoagents/agent-orchestrator/backend/internal/cdc"
	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/ports"
	chatsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/chat"
	crewsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/crew"
	sessionsvc "github.com/aoagents/agent-orchestrator/backend/internal/service/session"
	sessionmanager "github.com/aoagents/agent-orchestrator/backend/internal/session_manager"
	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite/store"
)

// crewApprovalSecretStdinEnv is a boolean marker ("1") telling the daemon that
// Electron main wrote a per-launch approval secret on stdin. The secret itself
// never enters the environment, and this marker is scrubbed right after read.
const crewApprovalSecretStdinEnv = "AO_CREW_APPROVAL_SECRET_STDIN"

// readDaemonStdin reads the private stdin handoff once when Electron main
// signals either the browser runtime token or the crew approval secret.
// Reading once avoids browserruntime.ReadRuntimeToken's internal bufio.Reader
// buffering and discarding the second line.
func readDaemonStdin(r io.Reader) (browserStdin io.Reader, crewSecret string, err error) {
	wantBrowser := os.Getenv(browserruntime.RuntimeTokenStdinEnv) == "1"
	wantCrew := os.Getenv(crewApprovalSecretStdinEnv) == "1"
	if wantCrew {
		_ = os.Unsetenv(crewApprovalSecretStdinEnv)
	}
	if !wantBrowser && !wantCrew {
		return r, "", nil
	}
	const maxStdinBytes = 1024
	raw, readErr := io.ReadAll(io.LimitReader(r, maxStdinBytes+1))
	if readErr != nil {
		return nil, "", errors.Errorf("read daemon stdin handoff: %w", readErr)
	}
	if len(raw) > maxStdinBytes {
		return nil, "", errors.Errorf("daemon stdin handoff exceeded %d bytes", maxStdinBytes)
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	idx := 0
	if wantBrowser {
		line := ""
		if idx < len(lines) {
			line = lines[idx]
			idx++
		}
		browserStdin = bytes.NewReader([]byte(line + "\n"))
	} else {
		browserStdin = bytes.NewReader(nil)
	}
	if wantCrew {
		if idx < len(lines) {
			crewSecret = strings.TrimSpace(lines[idx])
		}
		if crewSecret == "" || len(crewSecret) > 256 {
			return nil, "", errors.Errorf("crew approval secret handoff was missing or invalid")
		}
	}
	return browserStdin, crewSecret, nil
}

type crewSessions struct {
	svc *sessionsvc.Service
}

func (c crewSessions) ClaimCrewPR(ctx context.Context, sessionID domain.SessionID, prURL string) error {
	_, err := c.svc.ClaimPR(ctx, sessionID, prURL, sessionsvc.ClaimPROptions{OpenedBySession: true})
	return err
}

func (c crewSessions) ResumeCrewSession(ctx context.Context, sessionID domain.SessionID) error {
	_, err := c.svc.ResumeAgent(ctx, sessionID)
	return err
}

type tuiTurnStopper interface {
	StopTUITurn(ctx context.Context, id domain.SessionID) error
}

type crewTerminals struct {
	turns tuiTurnStopper
}

func (c crewTerminals) StopCrewTerminal(ctx context.Context, sessionID domain.SessionID) (bool, error) {
	switch err := c.turns.StopTUITurn(ctx, sessionID); {
	case errors.Is(err, sessionmanager.ErrNoActiveTurn):
		return false, nil
	case err == nil, errors.Is(err, sessionmanager.ErrTurnStopPending):
		return true, nil
	default:
		return false, err
	}
}

func newCrewService(
	ctx context.Context,
	log *slog.Logger,
	events *cdc.Broadcaster,
	st *store.Store,
	sessionSvc *sessionsvc.Service,
	chatSvc *chatsvc.Service,
	planSvc *planviz.Service,
	specSvc *specs.Service,
	sessMgr any,
	approvalSecret string,
) *crewsvc.Service {
	taskNamer, _ := sessMgr.(crewsvc.TaskNamer)
	branchRenamer, _ := sessMgr.(crewsvc.BranchRenamer)
	sessions := crewSessions{svc: sessionSvc}
	var terminals crewsvc.TerminalStopper
	if stopper, ok := sessMgr.(tuiTurnStopper); ok {
		terminals = crewTerminals{turns: stopper}
	}
	svc := crewsvc.New(st, sessionSvc,
		crewsvc.WithRelay(chatSvc),
		crewsvc.WithSessionPauser(chatSvc),
		crewsvc.WithBusyRoomNotifier(chatSvc),
		crewsvc.WithSessionResumer(sessions),
		crewsvc.WithTerminalStopper(terminals),
		crewsvc.WithLogger(log),
		crewsvc.WithApprovalSecret(approvalSecret),
		crewsvc.WithStructuredPlanApprover(func(ctx context.Context, jobID, secret string) error {
			_, err := planSvc.ApproveStructuredPlan(ctx, planviz.CrewPlanID(jobID), secret)
			return err
		}),
		crewsvc.WithFeaturesMovedToSpecs(specSvc.HasMovedCrewFeatures),
		crewsvc.WithTaskNamer(taskNamer),
		crewsvc.WithBranchRenamer(branchRenamer),
		crewsvc.WithPRClaimer(sessions),
		crewsvc.WithBackgroundContext(ctx),
	)
	chatSvc.SetCrewPen(svc)
	events.Subscribe(forwardStoppedMembers(svc.MemberStopped))
	svc.SettleAfterStart()
	return svc
}

// forwardStoppedMembers tells the crew about sessions whose agent ended, so the pen does not stay with them.
func forwardStoppedMembers(stopped func(domain.SessionID)) func(cdc.Event) {
	return func(e cdc.Event) {
		if e.Type != cdc.EventSessionUpdated {
			return
		}
		var payload struct {
			Activity     domain.ActivityState `json:"activity"`
			IsTerminated bool                 `json:"isTerminated"`
		}
		if err := json.Unmarshal(e.Payload, &payload); err == nil && (payload.IsTerminated || payload.Activity == domain.ActivityExited) {
			stopped(domain.SessionID(e.SessionID))
		}
	}
}

func wirePlanSpecs(planSvc *planviz.Service, specSvc *specs.Service) {
	planSvc.SetPlanSpecHooks(specSvc.SyncPlanProposals, specSvc.AcceptPlanProposals)
	planSvc.SetOnPlanUpdated(specSvc.OnPlanUpdated)
	planSvc.SetRuleTexts(specSvc.RuleTexts)
}

func wireForkCallbacks(
	planSvc *planviz.Service,
	specSvc *specs.Service,
	sessionSvc *sessionsvc.Service,
	chatSvc *chatsvc.Service,
	st *store.Store,
) {
	planSvc.SetPlanReviewLauncher(func(ctx context.Context, req planviz.PlanReviewLaunchRequest) (string, error) {
		sess, _, _, err := sessionSvc.Spawn(ctx, ports.SpawnConfig{
			ProjectID:           req.Plan.ProjectID,
			Kind:                domain.KindWorker,
			Harness:             domain.AgentHarness(req.Harness),
			RequestedMode:       domain.SessionModeChat,
			Prompt:              req.Prompt,
			DisplayName:         "Plan review",
			DisplayNameExplicit: true,
			ReadOnly:            true,
			JoinSession:         req.Plan.SessionID,
		})
		if err != nil {
			return "", err
		}
		return string(sess.ID), nil
	})
	planSvc.SetGateOwnerNotifier(func(ctx context.Context, _ domain.StructuredPlan, _ domain.StructuredPlanStep, ownerSessionID domain.SessionID, message string) {
		if ownerSessionID == "" || strings.TrimSpace(message) == "" {
			return
		}
		_, _ = chatSvc.RelaySessionChatTurn(ctx, ownerSessionID, message, "", ports.MessageDeliveryOptions{
			SenderName: "Plans",
		})
	})
	specSvc.SetProposerNotifier(func(ctx context.Context, _ domain.ProjectID, proposedBy, planID, message string) {
		if strings.TrimSpace(message) == "" {
			return
		}
		target := specProposerSession(ctx, st, domain.SessionID(strings.TrimSpace(proposedBy)), planID)
		if target == "" {
			return
		}
		_, _ = chatSvc.RelaySessionChatTurn(ctx, target, message, "", ports.MessageDeliveryOptions{
			SenderName:     "Specs",
			AuthoredByUser: true,
		})
	})
}

// specProposerSession picks who hears about a spec proposal: its proposer, else the PM or owner of the plan's crew job, else the plan's session.
func specProposerSession(ctx context.Context, st *store.Store, proposedBy domain.SessionID, planID string) domain.SessionID {
	if proposedBy != "" {
		if _, found, err := st.GetSession(ctx, proposedBy); err == nil && found {
			return proposedBy
		}
	}
	if planID == "" {
		return ""
	}
	plan, found, err := st.GetStructuredPlan(ctx, planID)
	if err != nil || !found {
		return ""
	}
	if plan.CrewJobID != "" {
		if job, found, err := st.GetCrewJob(ctx, plan.CrewJobID); err == nil && found {
			pmSeat, _ := job.SeatFor(domain.CrewPMID)
			return cmp.Or(pmSeat.SessionID, job.OwnerSessionID, plan.SessionID)
		}
	}
	return plan.SessionID
}
