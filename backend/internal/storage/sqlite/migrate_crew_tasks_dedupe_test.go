package sqlite

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"
	_ "modernc.org/sqlite"
)

func TestCrewTasksDedupeByPositionMigration(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "crew-dedupe.db")
	db, err := sql.Open("sqlite", dbPath+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()

	const priorVersion = 20261222045658520
	const dedupeVersion = 20261222090552467

	runUpTo := func(version int64) {
		t.Helper()
		gooseMu.Lock()
		defer gooseMu.Unlock()
		goose.SetBaseFS(migrationsFS)
		defer goose.SetBaseFS(nil)
		goose.SetLogger(goose.NopLogger())
		if err := goose.SetDialect("sqlite3"); err != nil {
			t.Fatal(err)
		}
		if err := goose.UpTo(db, "migrations", version); err != nil {
			t.Fatalf("goose.UpTo(%d): %v", version, err)
		}
	}

	runUpTo(priorVersion)

	if _, err := db.Exec(`
		INSERT INTO projects (id, path, repo_origin_url, display_name, registered_at, config, kind)
		VALUES ('mer', '/tmp/mer', 'https://github.com/o/r', 'Mer', '2026-12-22T00:00:00Z', '{}', 'single_repo')
	`); err != nil {
		t.Fatal(err)
	}

	// Exact shape of the live duplicate job: 9 positions, 18 rows, 11 distinct titles
	// (7 positions match plan_steps_json[position] on both rows; 2 positions changed
	// wording between the first and second plan submission).
	planSteps := []string{
		"Pilot: Builder reads lib/hydration in full",
		"PM registers 22 F-n records (revised)",
		"Reviewer spot-checks pilot R-n against code",
		"Batch A (Builder): authentication, health-assessment",
		"Batch B (Builder): nutrition, steps, weight",
		"Batch C (Builder): smart-bottle, ai-coach",
		"PM sets every F-n to shipped",
		"QA runs done-when checks (revised)",
		"Captain confirms checks pass",
	}
	stepsJSON, _ := json.Marshal(planSteps)
	if _, err := db.Exec(`
		INSERT INTO crew_jobs (
			id, project_id, title, title_source, input_text, input_links_json, phase, branch,
			plan_summary, plan_steps_json, pm_brief, approved_at,
			agent_msg_count, agent_msg_budget, latest_sequence,
			pen_member_id, pen_queue_json, pr_url, pr_number, plan_splits_json,
			created_at, updated_at
		) VALUES (
			'job-dup', 'mer', 'Specs', 'named', 'Write specs', '[]', 'running', 'crew/specs',
			'Summary', ?, '', '2026-12-22T01:00:00Z',
			0, 120, 1,
			'builder', '[]', '', 0, '[]',
			'2026-12-22T00:00:00Z', '2026-12-22T01:00:00Z'
		)
	`, string(stepsJSON)); err != nil {
		t.Fatal(err)
	}

	// Insert first-submission rows (positions 0..8), with 2 stale titles at pos 1 & 7,
	// and advanced states on some first-submission rows that must carry over.
	firstTitles := []string{
		planSteps[0],
		"PM registers 20 F-n records (old)",
		planSteps[2],
		planSteps[3],
		planSteps[4],
		planSteps[5],
		planSteps[6],
		"QA runs old checks (old)",
		planSteps[8],
	}
	firstStates := []string{"done", "pending", "pending", "in_progress", "pending", "pending", "pending", "in_progress", "pending"}
	secondStates := []string{"pending", "pending", "pending", "pending", "in_progress", "pending", "pending", "pending", "pending"}

	for pos := range 9 {
		if _, err := db.Exec(
			`INSERT INTO crew_tasks (id, job_id, position, title, assignee_id, state, updated_at) VALUES (?, 'job-dup', ?, ?, 'builder', ?, '2026-12-22T01:00:00Z')`,
			fmt.Sprintf("old-%d", pos), pos, firstTitles[pos], firstStates[pos],
		); err != nil {
			t.Fatal(err)
		}
	}
	for pos := range 9 {
		if _, err := db.Exec(
			`INSERT INTO crew_tasks (id, job_id, position, title, assignee_id, state, updated_at) VALUES (?, 'job-dup', ?, ?, 'builder', ?, '2026-12-22T01:00:32Z')`,
			fmt.Sprintf("new-%d", pos), pos, planSteps[pos], secondStates[pos],
		); err != nil {
			t.Fatal(err)
		}
	}

	// Record a handoff message pointing at a dropped first-submission task ID.
	if _, err := db.Exec(`
		INSERT INTO crew_messages (id, job_id, sequence, author_kind, author_id, kind, text, mentions_json, handoff_to_id, handoff_task_id, created_at)
		VALUES ('msg-h1', 'job-dup', 1, 'member', 'builder', 'handoff', 'passing pen', '["qa"]', 'qa', 'old-3', '2026-12-22T02:00:00Z')
	`); err != nil {
		t.Fatal(err)
	}

	runUpTo(dedupeVersion)

	type row struct {
		id    string
		pos   int
		title string
		state string
	}
	rows, err := db.Query(`SELECT id, position, title, state FROM crew_tasks WHERE job_id = 'job-dup' ORDER BY position ASC`)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()

	var got []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.pos, &r.title, &r.state); err != nil {
			t.Fatal(err)
		}
		got = append(got, r)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if len(got) != 9 {
		t.Fatalf("surviving rows = %d, want 9: %+v", len(got), got)
	}
	wantStates := []string{"done", "pending", "pending", "in_progress", "in_progress", "pending", "pending", "in_progress", "pending"}
	for pos, r := range got {
		wantID := fmt.Sprintf("new-%d", pos)
		if r.id != wantID || r.pos != pos || r.title != planSteps[pos] || r.state != wantStates[pos] {
			t.Errorf("pos %d = %+v, want id=%s title=%q state=%s", pos, r, wantID, planSteps[pos], wantStates[pos])
		}
	}

	var handoffTaskID string
	if err := db.QueryRow(`SELECT handoff_task_id FROM crew_messages WHERE id = 'msg-h1'`).Scan(&handoffTaskID); err != nil {
		t.Fatal(err)
	}
	if handoffTaskID != "new-3" {
		t.Fatalf("handoff_task_id = %q, want new-3", handoffTaskID)
	}
}
