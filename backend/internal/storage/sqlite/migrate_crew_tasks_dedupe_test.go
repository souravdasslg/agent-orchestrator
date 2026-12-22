package sqlite

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"testing"

	"github.com/pressly/goose/v3"
	_ "modernc.org/sqlite"
)

const (
	crewDedupePriorVersion = 20261222045658520
	crewDedupeVersion      = 20261222090552467
)

func openCrewDedupeDB(t *testing.T) (*sql.DB, func(version int64)) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "crew-dedupe.db")
	db, err := sql.Open("sqlite", dbPath+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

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

	runUpTo(crewDedupePriorVersion)

	if _, err := db.Exec(`
		INSERT INTO projects (id, path, repo_origin_url, display_name, registered_at, config, kind)
		VALUES ('mer', '/tmp/mer', 'https://github.com/o/r', 'Mer', '2026-12-22T00:00:00Z', '{}', 'single_repo')
	`); err != nil {
		t.Fatal(err)
	}

	return db, runUpTo
}

func TestCrewTasksDedupeByPositionMigration(t *testing.T) {
	db, runUpTo := openCrewDedupeDB(t)

	// Two submissions of one plan: 9 positions, 18 rows, 11 titles, since 2 steps changed wording.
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

	// The first submission has old titles at positions 1 and 7, and states that must carry over.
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
	firstStates := []string{"done", "pending", "pending", "in_progress", "pending", "pending", "pending", "pending", "pending"}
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
		VALUES ('msg-p1', 'job-dup', 1, 'member', 'captain', 'plan', 'plan', '[]', '', '', '2026-12-22T01:00:00Z'),
		       ('msg-p2', 'job-dup', 2, 'member', 'captain', 'plan', 'plan', '[]', '', '', '2026-12-22T01:00:32Z'),
		       ('msg-h1', 'job-dup', 3, 'member', 'builder', 'handoff', 'passing pen', '["qa"]', 'qa', 'old-3', '2026-12-22T02:00:00Z')
	`); err != nil {
		t.Fatal(err)
	}

	runUpTo(crewDedupeVersion)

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
	wantStates := []string{"done", "pending", "pending", "in_progress", "in_progress", "pending", "pending", "pending", "pending"}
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

type dedupeTask struct {
	job, id  string
	position int
	title    string
	assignee string
	state    string
	at       string
}

func TestCrewTasksDedupeCases(t *testing.T) {
	const first, second, later = "01:00", "02:00", "03:00"
	for _, tc := range []struct {
		name  string
		plans map[string]string
		posts map[string][]string
		tasks []dedupeTask
		want  []string
	}{
		{
			name:  "jobs that share task IDs stay apart",
			plans: map[string]string{"a": `["Design","Build"]`, "b": `["Build","Design"]`},
			posts: map[string][]string{"a": {first}, "b": {second}},
			tasks: []dedupeTask{
				{"a", "step-1", 0, "Design", "", "done", later},
				{"a", "step-2", 1, "Build", "qa", "in_progress", later},
				{"b", "step-2", 0, "Build", "", "pending", second},
				{"b", "step-1", 1, "Design", "", "pending", second},
			},
			want: []string{"a step-1 0 Design [] done", "a step-2 1 Build [qa] in_progress", "b step-2 0 Build [] pending", "b step-1 1 Design [] pending"},
		},
		{
			name:  "started and hand-added tasks move to a free position",
			plans: map[string]string{"a": `["Design","Build","Test"]`},
			posts: map[string][]string{"a": {first, second}},
			tasks: []dedupeTask{
				{"a", "old-0", 0, "Sketch", "", "done", later},
				{"a", "old-1", 1, "Write it", "", "pending", first},
				{"a", "hand", 2, "Ask legal", "", "pending", "01:30"},
				{"a", "new-0", 0, "Design", "", "pending", second},
				{"a", "new-1", 1, "Build", "", "pending", second},
				{"a", "new-2", 2, "Test", "", "pending", second},
			},
			want: []string{"a new-0 0 Design [] pending", "a new-1 1 Build [] pending", "a new-2 2 Test [] pending", "a old-0 3 Sketch [] done", "a hand 4 Ask legal [] pending"},
		},
		{
			name:  "a one-step plan sent again replaces the old step",
			plans: map[string]string{"a": `["Design v2"]`},
			posts: map[string][]string{"a": {first, second}},
			tasks: []dedupeTask{
				{"a", "old", 0, "Design v1", "", "pending", first},
				{"a", "new", 0, "Design v2", "", "pending", second},
			},
			want: []string{"a new 0 Design v2 [] pending"},
		},
		{
			name:  "a shorter plan drops the old plan's last steps",
			plans: map[string]string{"a": `["Design"]`},
			posts: map[string][]string{"a": {first, second}},
			tasks: []dedupeTask{
				{"a", "old-0", 0, "Design", "", "pending", first},
				{"a", "old-1", 1, "Build", "", "pending", first},
				{"a", "old-2", 2, "Test", "", "in_progress", later},
				{"a", "new-0", 0, "Design", "", "pending", second},
			},
			want: []string{"a new-0 0 Design [] pending", "a old-2 2 Test [] in_progress"},
		},
		{
			name:  "the started copy's assignee is kept",
			plans: map[string]string{"a": `["Design","Build"]`},
			posts: map[string][]string{"a": {first, second}},
			tasks: []dedupeTask{
				{"a", "old-0", 0, "Design", "builder", "in_progress", later},
				{"a", "old-1", 1, "Build", "", "done", later},
				{"a", "new-0", 0, "Design", "qa", "pending", second},
				{"a", "new-1", 1, "Build", "qa", "pending", second},
			},
			want: []string{"a new-0 0 Design [builder] in_progress", "a new-1 1 Build [qa] done"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, runUpTo := openCrewDedupeDB(t)
			for job, steps := range tc.plans {
				if _, err := db.Exec(`
					INSERT INTO crew_jobs (
						id, project_id, title, title_source, input_text, input_links_json, phase, branch,
						plan_summary, plan_steps_json, pm_brief, approved_at, agent_msg_count, agent_msg_budget, latest_sequence,
						pen_member_id, pen_queue_json, pr_url, pr_number, plan_splits_json, created_at, updated_at
					) VALUES (?, 'mer', 'T', 'named', 'x', '[]', 'running', 'crew/x', 'S', ?, '', '',
						0, 120, 0, 'builder', '[]', '', 0, '[]', '2026-12-22T00:00:00Z', '2026-12-22T00:00:00Z')`, job, steps); err != nil {
					t.Fatal(err)
				}
				for i, at := range tc.posts[job] {
					if _, err := db.Exec(`
						INSERT INTO crew_messages (id, job_id, sequence, author_kind, author_id, kind, text, mentions_json, handoff_to_id, handoff_task_id, created_at)
						VALUES (?, ?, ?, 'member', 'captain', 'plan', 'plan', '[]', '', '', ?)`,
						fmt.Sprintf("%s-plan-%d", job, i), job, i+1, "2026-12-22T"+at+":00Z"); err != nil {
						t.Fatal(err)
					}
				}
			}
			for _, task := range tc.tasks {
				if _, err := db.Exec(`INSERT INTO crew_tasks (id, job_id, position, title, assignee_id, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
					task.id, task.job, task.position, task.title, task.assignee, task.state, "2026-12-22T"+task.at+":00Z"); err != nil {
					t.Fatal(err)
				}
			}

			runUpTo(crewDedupeVersion)

			rows, err := db.Query(`SELECT job_id || ' ' || id || ' ' || position || ' ' || title || ' [' || assignee_id || '] ' || state FROM crew_tasks ORDER BY job_id, position`)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = rows.Close() }()
			var got []string
			for rows.Next() {
				var row string
				if err := rows.Scan(&row); err != nil {
					t.Fatal(err)
				}
				got = append(got, row)
			}
			if err := rows.Err(); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("tasks = %q\nwant    %q", got, tc.want)
			}
		})
	}
}
