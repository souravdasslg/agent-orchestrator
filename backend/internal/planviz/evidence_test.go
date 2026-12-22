package planviz_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
	"github.com/aoagents/agent-orchestrator/backend/internal/planviz"
	"github.com/aoagents/agent-orchestrator/backend/internal/storage/sqlite"
)

func TestEvidenceWindowMatchingGateSendBackAndAccept(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	st, err := sqlite.Open(dataDir)
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })

	rawDB, err := sql.Open("sqlite", "file:"+filepath.Join(dataDir, "ao.db")+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	require.NoError(t, err)
	t.Cleanup(func() { _ = rawDB.Close() })

	t0 := time.Date(2026, 12, 18, 14, 30, 0, 0, time.UTC)
	clock := t0
	nowFn := func() time.Time { return clock }

	sess := seedPlanSession(t, st, "proj-ev", "sess-ev", t0)
	convID := "conv-ev"
	_, err = st.CreateConversation(ctx, convID, domain.ConversationScopeSession, "proj-ev", sess.ID, t0)
	require.NoError(t, err)
	_, err = st.AppendUserMessage(ctx, convID, sess.ID, "gen-ev", domain.ConversationMessage{
		ID: "msg-ev", Origin: domain.MessageOriginHuman, Text: "Export CSV", ClientMessageID: "c-ev", CreatedAt: t0,
	}, "pt-ev", t0)
	require.NoError(t, err)

	notices := []string{}
	svc := planviz.NewService(st, planviz.NewRecorder(st, nil),
		planviz.WithServiceClock(nowFn),
		planviz.WithApprovalSecret("ev-secret"),
	)
	t.Cleanup(svc.Close)
	svc.SetGateOwnerNotifier(func(_ context.Context, _ domain.StructuredPlan, _ domain.StructuredPlanStep, _ domain.SessionID, message string) {
		notices = append(notices, message)
	})

	plan, err := svc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Add CSV export",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:           "step-bench",
				Title:        "Stream big reports",
				Requirements: []string{"F-12 R-1"},
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-bench", Text: "50k rows under 2 s", Limit: "2 s", Kind: "command", Proof: "npm run bench:export"},
					{ID: "chk-ci", Text: "CI green on PR", Kind: "ci", Proof: "export-ci"},
				},
			},
			{
				ID:    "step-downstream",
				Title: "Open PR",
				Needs: []string{"step-bench"},
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-final", Text: "Final manual signoff", Kind: "manual"},
				},
			},
		},
	})
	require.NoError(t, err)
	_, err = svc.ApproveStructuredPlan(ctx, plan.ID, "ev-secret")
	require.NoError(t, err)

	// Start step-bench at t0 + 1m.
	clock = t0.Add(time.Minute)
	_, err = svc.UpdateStructuredStep(ctx, sess.ID, "step-bench", planviz.StructuredStepActionInput{Action: "start"})
	require.NoError(t, err)

	// 1. Claiming before any command ran stays pending with "claimed, no run found".
	ck, err := svc.ClaimStructuredCheck(ctx, sess.ID, "chk-bench", planviz.StructuredCheckClaimInput{Value: "5.8 s"})
	require.NoError(t, err)
	require.Equal(t, domain.PlanCheckPending, ck.State)
	require.NotNil(t, ck.Evidence)
	require.Equal(t, "claimed, no run found", ck.Evidence.Note)

	// 2. A command activity exits non-zero -> check fails, step fails, downstream blocks, owner notified.
	clock = t0.Add(2 * time.Minute)
	require.NoError(t, st.UpsertActivity(ctx, convID, "pt-ev", domain.ConversationActivity{
		ID:        "cmd-fail",
		Kind:      domain.ActivityKindCommand,
		Status:    domain.ActivityStatusFailed,
		Summary:   "npm run bench:export -- --rows 50000",
		Detail:    []byte(`{"command":"npm run bench:export -- --rows 50000","exitCode":1}`),
		CreatedAt: clock,
		UpdatedAt: clock,
	}, clock))

	ck, err = svc.ClaimStructuredCheck(ctx, sess.ID, "chk-bench", planviz.StructuredCheckClaimInput{Value: "5.8 s"})
	require.NoError(t, err)
	require.Equal(t, domain.PlanCheckFailed, ck.State)
	require.NotEmpty(t, notices)

	det, found, err := svc.Get(ctx, plan.ID)
	require.NoError(t, err)
	require.True(t, found)
	require.True(t, det.HasFailedGate)
	require.Equal(t, domain.StructuredStepFailed, det.StructuredPlan.Steps[0].State)
	require.Equal(t, domain.StructuredStepBlocked, det.StructuredPlan.Steps[1].State)

	// 3. Send back unblocks downstream, bumps tries, notifies owner.
	sentBack, err := svc.SendBackStructuredStep(ctx, plan.ID, "step-bench", planviz.StructuredStepSendBackInput{Note: "stream in chunks"}, "ev-secret")
	require.NoError(t, err)
	require.Equal(t, 2, sentBack.Steps[0].Tries)
	require.Equal(t, domain.StructuredStepRunning, sentBack.Steps[0].State)
	require.Equal(t, domain.StructuredStepPending, sentBack.Steps[1].State)
	require.Len(t, notices, 2)

	// 4. Later rerun passes (exit 0) -> chk-bench turns checked.
	clock = t0.Add(4 * time.Minute)
	require.NoError(t, st.UpsertActivity(ctx, convID, "pt-ev", domain.ConversationActivity{
		ID:        "cmd-pass",
		Kind:      domain.ActivityKindCommand,
		Status:    domain.ActivityStatusCompleted,
		Summary:   "npm run bench:export -- --rows 50000",
		Detail:    []byte(`{"command":"npm run bench:export -- --rows 50000","exitCode":0}`),
		CreatedAt: clock,
		UpdatedAt: clock,
	}, clock))

	// Insert usage cost event inside window AND one outside window to verify time filtering.
	_, err = rawDB.ExecContext(ctx, `INSERT INTO usage_bindings (id, session_id, harness, native_root_id, initial_model_id, state, last_error_code, updated_at, provider_hint) VALUES (1, ?, 'claude-code', 'root-1', 'claude', 'active', '', ?, '')`, string(sess.ID), clock.Format(time.RFC3339))
	require.NoError(t, err)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO usage_sources (id, binding_id, kind, artifact_path, state, updated_at) VALUES (1, 1, 'claude_main', '/tmp/t.jsonl', 'active', ?)`, clock.Format(time.RFC3339))
	require.NoError(t, err)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO model_usage_events (binding_id, usage_source_id, provider_id, model_id, usage_measurement_kind, input_tokens, output_tokens, source_event_key, created_at, estimated_cost_nanos, pricing_version) VALUES (1, 1, 'anthropic', 'claude', 'native_reported', 1000, 500, 'ev-in', ?, 2500000, 'v1')`, clock.Format(time.RFC3339))
	require.NoError(t, err)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO model_usage_events (binding_id, usage_source_id, provider_id, model_id, usage_measurement_kind, input_tokens, output_tokens, source_event_key, created_at, estimated_cost_nanos, pricing_version) VALUES (1, 1, 'anthropic', 'claude', 'native_reported', 9999, 9999, 'ev-old', ?, 99000000, 'v1')`, t0.Add(-time.Hour).Format(time.RFC3339))
	require.NoError(t, err)

	// Mark step ran at t0 + 4m, then record a PR + CI check on head commit at t0 + 5m.
	_, err = svc.UpdateStructuredStep(ctx, sess.ID, "step-bench", planviz.StructuredStepActionInput{Action: "ran"})
	require.NoError(t, err)

	clock = t0.Add(5 * time.Minute)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO pr (url, session_id, number, pr_state, review_decision, ci_state, mergeability, updated_at, provider, host, repo, provider_id, source_branch, target_branch, head_sha, title, author, observed_at) VALUES ('https://github.com/o/r/pull/214', ?, 214, 'open', 'none', 'passing', 'mergeable', ?, 'github', 'github.com', 'o/r', '214', 'feat/csv', 'main', 'headsha2', 'Add CSV', 'dev', ?)`, string(sess.ID), clock.Format(time.RFC3339), clock.Format(time.RFC3339))
	require.NoError(t, err)
	// Older commit CI failure must be ignored; head commit passing check satisfies chk-ci.
	_, err = rawDB.ExecContext(ctx, `INSERT INTO pr_checks (pr_url, name, commit_hash, status, url, log_tail, created_at, conclusion, details) VALUES ('https://github.com/o/r/pull/214', 'export-ci', 'oldsha1', 'failed', '', '', ?, 'failure', '')`, t0.Add(2*time.Minute).Format(time.RFC3339))
	require.NoError(t, err)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO pr_checks (pr_url, name, commit_hash, status, url, log_tail, created_at, conclusion, details) VALUES ('https://github.com/o/r/pull/214', 'export-ci', 'headsha2', 'passed', '', '', ?, 'success', '')`, clock.Format(time.RFC3339))
	require.NoError(t, err)

	ciCk, err := svc.ClaimStructuredCheck(ctx, sess.ID, "chk-ci", planviz.StructuredCheckClaimInput{})
	require.NoError(t, err)
	require.Equal(t, domain.PlanCheckChecked, ciCk.State)
	require.Equal(t, "headsha2", ciCk.Evidence.CommitSHA)

	// Both checks on step-bench are now checked -> step-bench closes!
	detAfter, _, err := svc.Get(ctx, plan.ID)
	require.NoError(t, err)
	require.Equal(t, domain.StructuredStepChecked, detAfter.StructuredPlan.Steps[0].State)

	// Evidence query returns commands, checks, and ONLY the in-window cost!
	evResp, err := svc.GetStepEvidence(ctx, plan.ID, "step-bench")
	require.NoError(t, err)
	require.Equal(t, int64(2500000), evResp.CostNanos)
	require.Equal(t, int64(1000), evResp.InputTokens)
	require.NotEmpty(t, evResp.Items)

	// Accept anyway on downstream step's check closes the plan.
	acc, err := svc.DecideStructuredCheck(ctx, plan.ID, "chk-final", planviz.StructuredCheckDecisionInput{Decision: "accept", DecidedBy: "alice"}, "ev-secret")
	require.NoError(t, err)
	require.Equal(t, domain.PlanCheckAccepted, acc.State)
	require.Equal(t, "alice", acc.DecidedBy)
	require.NotNil(t, acc.DecidedAt)
}

func TestStructuredPlanStateGuardsSendBackChangeAndCICheckBeforeRan(t *testing.T) {
	ctx := context.Background()
	dataDir := t.TempDir()
	st, err := sqlite.Open(dataDir)
	require.NoError(t, err)
	t.Cleanup(func() { _ = st.Close() })

	rawDB, err := sql.Open("sqlite", "file:"+filepath.Join(dataDir, "ao.db")+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	require.NoError(t, err)
	t.Cleanup(func() { _ = rawDB.Close() })

	t0 := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	clock := t0
	sess := seedPlanSession(t, st, "proj-guard", "sess-guard", t0)

	proposedHookCalls := 0
	approvedHookCalls := 0
	updatedHookCalls := 0
	svc := planviz.NewService(st, planviz.NewRecorder(st, nil),
		planviz.WithServiceClock(func() time.Time { return clock }),
		planviz.WithApprovalSecret("guard-secret"),
	)
	t.Cleanup(svc.Close)
	svc.SetPlanSpecHooks(
		func(_ context.Context, _ domain.StructuredPlan) error {
			proposedHookCalls++
			return nil
		},
		func(_ context.Context, _ domain.StructuredPlan) error {
			approvedHookCalls++
			return nil
		},
	)
	svc.SetOnPlanUpdated(func(_ context.Context, _ domain.StructuredPlan) {
		updatedHookCalls++
	})

	// Flat check referencing unknown stepId must fail validation.
	_, err = svc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Bad flat check",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{ID: "step-1", Title: "Do work", Checks: []planviz.ProposeStructuredPlanCheckInput{{ID: "chk-1", Text: "ok", Kind: "manual"}}},
		},
		Checks: []planviz.ProposeStructuredPlanCheckInput{
			{ID: "chk-orphan", StepID: "no-such-step", Text: "orphan", Kind: "manual"},
		},
	})
	require.Error(t, err)

	plan, err := svc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title:            "Guard test plan",
		WaiveEmptyChecks: true,
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:    "step-1",
				Title: "Command and manual checks",
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-cmd", Text: "Run unit tests", Kind: "command", Proof: "go test ./..."},
					{ID: "chk-man", Text: "Manual signoff", Kind: "manual"},
					{ID: "chk-ci", Text: "CI passes", Kind: "ci", Proof: "ci-build"},
				},
			},
			{
				ID:    "step-empty",
				Title: "Zero check waived step",
			},
		},
	})
	require.NoError(t, err)
	require.Equal(t, 1, proposedHookCalls)

	// Before approval (proposed state), execution mutations must be rejected (no self-approval bypass).
	_, err = svc.UpdateStructuredStep(ctx, sess.ID, "step-1", planviz.StructuredStepActionInput{Action: "start"})
	require.Error(t, err)
	_, err = svc.RecordStructuredCheckRun(ctx, sess.ID, "chk-cmd", planviz.StructuredCheckRunInput{ExitCode: 0})
	require.Error(t, err)
	_, err = svc.ClaimStructuredCheck(ctx, sess.ID, "chk-cmd", planviz.StructuredCheckClaimInput{})
	require.Error(t, err)
	_, err = svc.DecideStructuredCheck(ctx, plan.ID, "chk-man", planviz.StructuredCheckDecisionInput{Decision: "tick"}, "guard-secret")
	require.Error(t, err)

	// Approve plan.
	_, err = svc.ApproveStructuredPlan(ctx, plan.ID, "guard-secret")
	require.NoError(t, err)
	require.Equal(t, 1, approvedHookCalls)

	// Re-approving an already approved plan without pending change must fail.
	_, err = svc.ApproveStructuredPlan(ctx, plan.ID, "guard-secret")
	require.Error(t, err)

	// RecordStructuredCheckRun rejects non-command check kind.
	_, err = svc.RecordStructuredCheckRun(ctx, sess.ID, "chk-man", planviz.StructuredCheckRunInput{ExitCode: 0})
	require.Error(t, err)

	// Start step-1 at t0 + 1m; CI completes at t0 + 2m BEFORE step ran at t0 + 3m.
	clock = t0.Add(time.Minute)
	_, err = svc.UpdateStructuredStep(ctx, sess.ID, "step-1", planviz.StructuredStepActionInput{Action: "start"})
	require.NoError(t, err)

	ciTime := t0.Add(2 * time.Minute)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO pr (url, session_id, number, pr_state, review_decision, ci_state, mergeability, updated_at, provider, host, repo, provider_id, source_branch, target_branch, head_sha, title, author, observed_at) VALUES ('https://github.com/o/r/pull/9', ?, 9, 'open', 'none', 'passing', 'mergeable', ?, 'github', 'github.com', 'o/r', '9', 'feat/g', 'main', 'sha9', 'Guard', 'dev', ?)`, string(sess.ID), ciTime.Format(time.RFC3339), ciTime.Format(time.RFC3339))
	require.NoError(t, err)
	_, err = rawDB.ExecContext(ctx, `INSERT INTO pr_checks (pr_url, name, commit_hash, status, url, log_tail, created_at, conclusion, details) VALUES ('https://github.com/o/r/pull/9', 'ci-build', 'sha9', 'passed', '', '', ?, 'success', '')`, ciTime.Format(time.RFC3339))
	require.NoError(t, err)

	clock = t0.Add(3 * time.Minute)
	afterRan, err := svc.UpdateStructuredStep(ctx, sess.ID, "step-1", planviz.StructuredStepActionInput{Action: "ran"})
	require.NoError(t, err)
	require.Equal(t, domain.PlanCheckChecked, afterRan.Steps[0].Checks[2].State)

	// Accept chk-cmd -> subsequent RecordStructuredCheckRun on accepted check must be rejected.
	_, err = svc.DecideStructuredCheck(ctx, plan.ID, "chk-cmd", planviz.StructuredCheckDecisionInput{Decision: "accept"}, "guard-secret")
	require.NoError(t, err)
	_, err = svc.RecordStructuredCheckRun(ctx, sess.ID, "chk-cmd", planviz.StructuredCheckRunInput{ExitCode: 1})
	require.Error(t, err)

	// Tick chk-man -> step-1 closes; run step-empty -> zero-check step closes and plan finishes!
	_, err = svc.DecideStructuredCheck(ctx, plan.ID, "chk-man", planviz.StructuredCheckDecisionInput{Decision: "tick"}, "guard-secret")
	require.NoError(t, err)
	afterEmpty, err := svc.UpdateStructuredStep(ctx, sess.ID, "step-empty", planviz.StructuredStepActionInput{Action: "ran"})
	require.NoError(t, err)
	require.Equal(t, domain.StructuredStepChecked, afterEmpty.Steps[1].State)
	require.Equal(t, domain.StructuredPlanFinished, afterEmpty.State)

	// Send back a checked step on a finished plan: must stay running and reopen the plan!
	reopened, err := svc.SendBackStructuredStep(ctx, plan.ID, "step-1", planviz.StructuredStepSendBackInput{Note: "needs rework"}, "guard-secret")
	require.NoError(t, err)
	require.Equal(t, domain.StructuredPlanRunning, reopened.State)
	require.Nil(t, reopened.FinishedAt)
	require.Equal(t, domain.StructuredStepRunning, reopened.Steps[0].State)
	require.Nil(t, reopened.Steps[0].CheckedAt)
	require.Nil(t, reopened.Steps[0].RanAt)
	for _, ck := range reopened.Steps[0].Checks {
		require.Equal(t, domain.PlanCheckPending, ck.State)
	}

	// Mid-run change adding a new check to closed step-empty must downgrade step-empty and fire all hooks.
	_, err = svc.ProposeStructuredPlan(ctx, sess.ID, planviz.ProposeStructuredPlanInput{
		Title: "Guard test plan v2",
		Features: []planviz.ProposeStructuredPlanFeatureInput{
			{FeatureID: "F-12", Relation: "adds", Draft: joinTestDraft},
		},
		Steps: []planviz.ProposeStructuredPlanStepInput{
			{
				ID:    "step-1",
				Title: "Command and manual checks",
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-cmd", Text: "Run unit tests", Kind: "command", Proof: "go test ./..."},
				},
			},
			{
				ID:    "step-empty",
				Title: "Now requires a check",
				Checks: []planviz.ProposeStructuredPlanCheckInput{
					{ID: "chk-new", Text: "Added verification", Kind: "manual"},
				},
			},
		},
	})
	require.NoError(t, err)
	require.Equal(t, 2, proposedHookCalls)

	prevUpdatedCalls := updatedHookCalls
	changedPlan, err := svc.ApproveStructuredPlan(ctx, plan.ID, "guard-secret")
	require.NoError(t, err)
	require.Equal(t, 2, approvedHookCalls)
	require.Equal(t, prevUpdatedCalls+1, updatedHookCalls)
	require.Equal(t, domain.StructuredStepRunning, changedPlan.Steps[1].State)
	require.Nil(t, changedPlan.Steps[1].CheckedAt)
}
