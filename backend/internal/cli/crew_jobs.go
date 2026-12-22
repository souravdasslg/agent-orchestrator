package cli

// Fork addition (Crew): CLI commands for crew jobs, plans, room messages,
// tasks, and completion. Plan approval is desktop app-only (no CLI approve).

import (
	"cmp"
	"context"
	"fmt"
	"io"
	"net/url"
	"os"
	"slices"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
)

type crewSeatStatusDTO struct {
	MemberID       string `json:"memberId"`
	SessionID      string `json:"sessionId,omitempty"`
	State          string `json:"state"`
	Doing          string `json:"doing,omitempty"`
	Standby        bool   `json:"standby,omitempty"`
	LastActivityAt string `json:"lastActivityAt,omitempty"`
	Waiting        *struct {
		Kind          string `json:"kind"`
		AfterMemberID string `json:"afterMemberId,omitempty"`
	} `json:"waiting,omitempty"`
	Harness          string `json:"harness,omitempty"`
	ObservedModel    string `json:"observedModel,omitempty"`
	ObservedEffort   string `json:"observedEffort,omitempty"`
	ConfiguredModel  string `json:"configuredModel,omitempty"`
	ConfiguredEffort string `json:"configuredEffort,omitempty"`
}

// stateText is the seat's state with what it waits for, such as "waiting (pen: designer)".
func (s crewSeatStatusDTO) stateText() string {
	if s.Standby && s.SessionID == "" {
		return "standby"
	}
	if s.Waiting == nil {
		return s.State
	}
	reason := s.Waiting.Kind
	if s.Waiting.AfterMemberID != "" {
		reason += ": " + s.Waiting.AfterMemberID
	}
	return s.State + " (" + reason + ")"
}

// reportedOrConfigured marks a setting the agent has not reported yet.
func reportedOrConfigured(observed, configured string) string {
	if observed == "" && configured != "" {
		return configured + " (configured)"
	}
	return cmp.Or(observed, "-")
}

type crewJobDTO struct {
	ID             string              `json:"id"`
	ProjectID      string              `json:"projectId"`
	Title          string              `json:"title"`
	Phase          string              `json:"phase"`
	Branch         string              `json:"branch"`
	Pen            string              `json:"pen,omitempty"`
	PausedAt       string              `json:"pausedAt,omitempty"`
	AgentMsgCount  int                 `json:"agentMsgCount,omitempty"`
	AgentMsgBudget int                 `json:"agentMsgBudget,omitempty"`
	BudgetBlocked  []string            `json:"budgetBlocked,omitempty"`
	Seats          []crewSeatStatusDTO `json:"seats,omitempty"`
	Tasks          []crewTaskDTO       `json:"tasks,omitempty"`
	LatestSequence int64               `json:"latestSequence"`
}

type crewJobsListDTO struct {
	Jobs []crewJobDTO `json:"jobs"`
}

type crewRoomMessageDTO struct {
	ID        string `json:"id"`
	JobID     string `json:"jobId"`
	Sequence  int64  `json:"sequence"`
	CreatedAt string `json:"createdAt"`
	Author    struct {
		Kind     string `json:"kind"`
		MemberID string `json:"memberId,omitempty"`
	} `json:"author"`
	Kind       string   `json:"kind"`
	Text       string   `json:"text"`
	Mentions   []string `json:"mentions"`
	Suppressed bool     `json:"suppressed,omitempty"`
}

type crewTaskDTO struct {
	ID         string `json:"id"`
	JobID      string `json:"jobId"`
	Title      string `json:"title"`
	AssigneeID string `json:"assigneeId,omitempty"`
	State      string `json:"state"`
}

type crewSessionSeatDTO struct {
	ProjectID string `json:"projectId"`
	JobID     string `json:"jobId"`
	MemberID  string `json:"memberId"`
}

// crewSeat looks up the calling session's crew seat; inSession is false outside an AO session.
func (c *commandContext) crewSeat(ctx context.Context) (seat crewSessionSeatDTO, inSession bool, err error) {
	sessionID := strings.TrimSpace(os.Getenv("AO_SESSION_ID"))
	if sessionID == "" {
		return seat, false, nil
	}
	err = c.getJSON(ctx, "sessions/"+url.PathEscape(sessionID)+"/crew-seat", &seat)
	return seat, true, err
}

// resolveCrewJob resolves (projectID, jobID) from explicit flags or the
// calling session's crew seat (via AO_SESSION_ID).
func (c *commandContext) resolveCrewJob(ctx context.Context, explicitProject, explicitJob string) (projectID, jobID string, err error) {
	explicitJob = strings.TrimSpace(explicitJob)
	if explicitJob != "" {
		projectID, err = c.crewProjectID(ctx, explicitProject)
		return projectID, explicitJob, err
	}
	if seat, _, err := c.crewSeat(ctx); err == nil && seat.JobID != "" {
		return seat.ProjectID, seat.JobID, nil
	}
	return "", "", usageError{errors.New("pass --job <job-id> or run inside a crew job session")}
}

func crewJobPath(projectID, jobID string) string {
	return "projects/" + url.PathEscape(projectID) + "/crew/jobs/" + url.PathEscape(jobID)
}

// postCrewJob resolves (projectID, jobID) and POSTs body to
// /projects/{project}/crew/jobs/{job}/{action}, decoding into dst.
func (c *commandContext) postCrewJob(ctx context.Context, explicitProject, explicitJob, action string, body, dst any) error {
	projectID, jobID, err := c.resolveCrewJob(ctx, explicitProject, explicitJob)
	if err != nil {
		return err
	}
	path := crewJobPath(projectID, jobID) + "/" + action
	return c.postJSON(ctx, path, body, dst)
}

func newCrewJobCommand(ctx *commandContext) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "job",
		Short: "Start, list, or cancel crew jobs",
		Long:  "Manage crew jobs. Plan approval is desktop app-only (click Approve in the room or Studio).",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			return cmd.Help()
		},
	}
	cmd.AddCommand(
		newCrewJobStartCommand(ctx),
		newCrewJobListCommand(ctx),
		newCrewJobCancelCommand(ctx),
	)
	return cmd
}

func newCrewJobStartCommand(ctx *commandContext) *cobra.Command {
	var project string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "start <request>",
		Short: "Start a new crew job",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var job crewJobDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/jobs"
			if err := ctx.postJSON(cmd.Context(), path, map[string]any{"text": args[0]}, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "started job %s (%s) on %s\n", job.ID, job.Phase, job.Branch)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewJobListCommand(ctx *commandContext) *cobra.Command {
	var project string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:     "ls",
		Aliases: []string{"list"},
		Short:   "List a project's crew jobs",
		Args:    usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var res crewJobsListDTO
			if err := ctx.getJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/crew/jobs", &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			writer := tabwriter.NewWriter(cmd.OutOrStdout(), 0, 4, 2, ' ', 0)
			_, _ = fmt.Fprintln(writer, "ID\tPHASE\tBRANCH\tTITLE")
			for _, job := range res.Jobs {
				_, _ = fmt.Fprintf(writer, "%s\t%s\t%s\t%s\n", job.ID, job.Phase, job.Branch, job.Title)
			}
			return writer.Flush()
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewJobCancelCommand(ctx *commandContext) *cobra.Command {
	var project, reason string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "cancel <job-id>",
		Short: "Cancel an open crew job",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var job crewJobDTO
			path := crewJobPath(projectID, strings.TrimSpace(args[0])) + "/cancel"
			if err := ctx.postJSON(cmd.Context(), path, map[string]any{"reason": reason}, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "cancelled job %s\n", job.ID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&reason, "reason", "", "Reason for cancelling")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewPlanCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, summary, pmBrief string
	var steps, seats, standby, splitFlags []string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "plan",
		Short: "Submit the Captain's plan and wait for desktop user approval",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			var splits []map[string]string
			for _, raw := range splitFlags {
				member, suffix, ok := strings.Cut(raw, ":")
				if !ok || strings.TrimSpace(member) == "" || strings.TrimSpace(suffix) == "" {
					return usageError{errors.Errorf("invalid --split %q: expected <memberId>:<branchSuffix>", raw)}
				}
				splits = append(splits, map[string]string{
					"memberId":     strings.TrimSpace(member),
					"branchSuffix": strings.TrimSpace(suffix),
				})
			}
			var job crewJobDTO
			path := crewJobPath(projectID, jobID) + "/plan"
			body := map[string]any{
				"summary": summary,
				"steps":   steps,
				"pmBrief": pmBrief,
				"seats":   seats,
				"standby": standby,
				"splits":  splits,
			}
			if err := ctx.postJSON(cmd.Context(), path, body, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			if _, err = fmt.Fprintf(cmd.OutOrStdout(), "plan posted for %s (phase: %s)\n", job.ID, job.Phase); err != nil {
				return err
			}
			return printCrewTasks(cmd.OutOrStdout(), job.Tasks)
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringVar(&summary, "summary", "", "Short summary of the plan")
	cmd.Flags().StringArrayVar(&steps, "step", nil, "Plan step (repeatable)")
	cmd.Flags().StringVar(&pmBrief, "pm-brief", "", "PM brief summary")
	cmd.Flags().StringArrayVar(&seats, "seat", nil, "Active member id or name to start at kickoff (repeatable)")
	cmd.Flags().StringArrayVar(&standby, "standby", nil, "Standby member id or name called later (repeatable)")
	cmd.Flags().StringArrayVar(&splitFlags, "split", nil, "Opt-in parallel split worktree as <memberId>:<branchSuffix> (repeatable)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func printCrewTasks(out io.Writer, tasks []crewTaskDTO) error {
	if len(tasks) == 0 {
		return nil
	}
	tw := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
	_, _ = fmt.Fprintln(tw, "\nTASK\tSTATE\tASSIGNEE\tTITLE")
	for _, task := range tasks {
		_, _ = fmt.Fprintf(tw, "%s\t%s\t%s\t%s\n", task.ID, task.State, task.AssigneeID, task.Title)
	}
	return tw.Flush()
}

func newCrewSayCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag string
	var mentions []string
	var mentionAll, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "say <message>",
		Short: "Post a message in the crew room",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			var msg crewRoomMessageDTO
			path := crewJobPath(projectID, jobID) + "/room"
			body := map[string]any{
				"text":       args[0],
				"mentions":   mentions,
				"mentionAll": mentionAll,
			}
			if err := ctx.postJSON(cmd.Context(), path, body, &msg); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), msg)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "posted #%d (%s)\n", msg.Sequence, msg.ID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringArrayVar(&mentions, "mention", nil, "Member id or name to wake (repeatable)")
	cmd.Flags().BoolVar(&mentionAll, "all", false, "Wake all active seated members")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewRoomCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag string
	var after int64
	var mine, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "room",
		Short: "Read the crew room's messages",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			if after < 0 {
				return usageError{errors.New("--after must be 0 or more")}
			}
			var seat crewSessionSeatDTO
			if mine {
				var inSession bool
				var err error
				if seat, inSession, err = ctx.crewSeat(cmd.Context()); err != nil {
					return err
				}
				if !inSession {
					return usageError{errors.New("--mine only works inside a crew job session")}
				}
			}
			projectID, jobID := seat.ProjectID, seat.JobID
			if jobID == "" || strings.TrimSpace(jobFlag) != "" {
				var err error
				if projectID, jobID, err = ctx.resolveCrewJob(cmd.Context(), project, jobFlag); err != nil {
					return err
				}
			}
			var room struct {
				Messages []crewRoomMessageDTO `json:"messages"`
			}
			if err := ctx.getJSON(cmd.Context(), fmt.Sprintf("%s/room?after=%d", crewJobPath(projectID, jobID), after), &room); err != nil {
				return err
			}
			if mine {
				room.Messages = slices.DeleteFunc(room.Messages, func(msg crewRoomMessageDTO) bool {
					return !slices.Contains(msg.Mentions, seat.MemberID)
				})
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), room)
			}
			for _, msg := range room.Messages {
				if _, err := fmt.Fprintf(cmd.OutOrStdout(), "#%d %s: %s\n", msg.Sequence, cmp.Or(msg.Author.MemberID, msg.Author.Kind), msg.Text); err != nil {
					return err
				}
			}
			return nil
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().Int64Var(&after, "after", 0, "Only messages after this number")
	cmd.Flags().BoolVar(&mine, "mine", false, "Only messages that mention you")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewAskCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "ask <member> <question>",
		Short: "Ask one crew member a direct question in the room",
		Args:  usageArgs(cobra.ExactArgs(2)),
		RunE: func(cmd *cobra.Command, args []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			target := strings.TrimSpace(args[0])
			question := strings.TrimSpace(args[1])
			text := question
			if !strings.Contains(strings.ToLower(text), "@"+strings.ToLower(target)) {
				text = "@" + target + " " + text
			}
			var msg crewRoomMessageDTO
			path := crewJobPath(projectID, jobID) + "/room"
			if err := ctx.postJSON(cmd.Context(), path, map[string]any{"text": text, "mentions": []string{target}}, &msg); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), msg)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "asked %s (#%d)\n", target, msg.Sequence)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewTaskCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, id, title, assignee, state string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "task",
		Short: "Create or update a task on the job's shared task list",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			var task crewTaskDTO
			body := map[string]any{"id": id, "title": title, "state": state}
			if cmd.Flags().Changed("assignee") {
				body["assigneeId"] = assignee
			}
			if err := ctx.postCrewJob(cmd.Context(), project, jobFlag, "tasks", body, &task); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), task)
			}
			_, err := fmt.Fprintf(cmd.OutOrStdout(), "task %s [%s]: %s\n", task.ID, task.State, task.Title)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringVar(&id, "id", "", "Existing task id to update")
	cmd.Flags().StringVar(&title, "title", "", "Task title")
	cmd.Flags().StringVar(&assignee, "assignee", "", "Assignee member id or name (pass an empty value to unassign)")
	cmd.Flags().StringVar(&state, "state", "", "Task state: pending, in_progress, or done (defaults to pending on create; keeps existing state on update)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewStatusCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "status",
		Short: "Inspect live seat states, agents, models, idle timestamps, pen holder, and message budget for a crew job",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			var job crewJobDTO
			path := crewJobPath(projectID, jobID)
			if err := ctx.getJSON(cmd.Context(), path, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			out := cmd.OutOrStdout()
			pausedNote := ""
			if job.PausedAt != "" {
				pausedNote = " (PAUSED)"
			}
			if _, err := fmt.Fprintf(out, "job %s [%s%s] branch=%s pen=%s budget=%d/%d\n", job.ID, job.Phase, pausedNote, job.Branch, job.Pen, job.AgentMsgCount, job.AgentMsgBudget); err != nil {
				return err
			}
			if len(job.BudgetBlocked) > 0 {
				if _, err := fmt.Fprintf(out, "budget_blocked: %s\n", strings.Join(job.BudgetBlocked, ", ")); err != nil {
					return err
				}
			}
			tw := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
			_, _ = fmt.Fprintln(tw, "MEMBER\tSTATE\tPEN\tAGENT\tMODEL\tEFFORT\tLAST_ACTIVE\tSESSION\tDOING")
			for _, seat := range job.Seats {
				pen := ""
				if job.Pen == seat.MemberID {
					pen = "yes"
				}
				_, _ = fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", seat.MemberID, seat.stateText(), pen, cmp.Or(seat.Harness, "-"),
					reportedOrConfigured(seat.ObservedModel, seat.ConfiguredModel), reportedOrConfigured(seat.ObservedEffort, seat.ConfiguredEffort),
					seat.LastActivityAt, seat.SessionID, seat.Doing)
			}
			if err := tw.Flush(); err != nil {
				return err
			}
			return printCrewTasks(out, job.Tasks)
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewDoneCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, note string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "done",
		Short: "Mark your seat done (or close the job when run by the Captain)",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			var job crewJobDTO
			if err := ctx.postCrewJob(cmd.Context(), project, jobFlag, "done", map[string]any{"note": note}, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			_, err := fmt.Fprintf(cmd.OutOrStdout(), "job %s phase: %s\n", job.ID, job.Phase)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringVar(&note, "note", "", "Summary note")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
