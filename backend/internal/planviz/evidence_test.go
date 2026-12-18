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

	require.NoError(t, st.UpsertProject(ctx, domain.ProjectRecord{
		ID:           "proj-ev",
		Path:         t.TempDir(),
		RegisteredAt: t0,
	}))
	sess, err := st.CreateSession(ctx, domain.SessionRecord{
		ID:        "sess-ev",
		ProjectID: "proj-ev",
		Harness:   domain.HarnessClaudeCode,
		Kind:      domain.KindWorker,
		Activity:  domain.Activity{State: domain.ActivityActive, LastActivityAt: t0},
		CreatedAt: t0,
		UpdatedAt: t0,
	})
	require.NoError(t, err)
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
