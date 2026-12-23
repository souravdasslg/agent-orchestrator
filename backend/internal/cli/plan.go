package cli

// Fork addition (Plans): CLI commands for structured plans (propose, step, check, run).

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/spf13/cobra"

	"github.com/aoagents/agent-orchestrator/backend/internal/process"
)

type cliStructuredPlanDTO struct {
	Plan struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		State    string `json:"state"`
		Revision int    `json:"revision"`
		Rules    []struct {
			Ref  string `json:"ref"`
			Text string `json:"text"`
		} `json:"rules"`
	} `json:"plan"`
}

type cliStructuredCheckDTO struct {
	Check struct {
		ID     string `json:"id"`
		PlanID string `json:"planId"`
		StepID string `json:"stepId"`
		Text   string `json:"text"`
		Kind   string `json:"kind"`
		Proof  string `json:"proof"`
		State  string `json:"state"`
	} `json:"check"`
}

func newPlanCommand(ctx *commandContext) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "plan",
		Short: "Propose and update structured plans and run check proofs",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			return cmd.Help()
		},
	}
	cmd.AddCommand(
		newPlanProposeCommand(ctx),
		newPlanStepCommand(ctx),
		newPlanCheckCommand(ctx),
		newPlanRunCommand(ctx),
	)
	return cmd
}

func resolvePlanSessionID(explicit string) (string, error) {
	sid := strings.TrimSpace(explicit)
	if sid == "" {
		sid = strings.TrimSpace(os.Getenv("AO_SESSION_ID"))
	}
	if sid == "" {
		return "", usageError{errors.New("pass --session <id> or run inside an AO session")}
	}
	return sid, nil
}

func newPlanProposeCommand(ctx *commandContext) *cobra.Command {
	var filePath string
	var jobID string
	var sessionID string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "propose",
		Short: "Propose or revise a structured plan from a JSON file or stdin",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			if strings.TrimSpace(filePath) == "" {
				return usageError{errors.New("--file is required (pass a path or '-')")}
			}
			var raw []byte
			if filePath == "-" {
				raw, err = io.ReadAll(ctx.deps.In)
			} else {
				raw, err = os.ReadFile(filePath)
			}
			if err != nil {
				return err
			}
			var payload map[string]any
			if err := json.Unmarshal(raw, &payload); err != nil {
				return usageError{fmt.Errorf("invalid plan JSON: %w", err)}
			}
			if strings.TrimSpace(jobID) != "" {
				payload["jobId"] = strings.TrimSpace(jobID)
			}
			var resp cliStructuredPlanDTO
			path := "sessions/" + url.PathEscape(sid) + "/plan"
			if err := ctx.postJSON(cmd.Context(), path, payload, &resp); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), resp)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "plan %s rev %d (%s): %s\n", resp.Plan.ID, resp.Plan.Revision, resp.Plan.State, resp.Plan.Title)
			return err
		},
	}
	cmd.Flags().StringVar(&filePath, "file", "", "Path to plan JSON file, or '-' to read stdin")
	cmd.Flags().StringVar(&jobID, "job", "", "Optional crew job id")
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newPlanStepCommand(ctx *commandContext) *cobra.Command {
	var note string
	var sessionID string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "step <step-id> <start|ran>",
		Short: "Mark a plan step as started or ran",
		Args:  usageArgs(cobra.ExactArgs(2)),
		RunE: func(cmd *cobra.Command, args []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			stepID := strings.TrimSpace(args[0])
			action := strings.TrimSpace(args[1])
			if action != "start" && action != "ran" {
				return usageError{errors.New("step action must be 'start' or 'ran'")}
			}
			body := map[string]any{"action": action}
			if strings.TrimSpace(note) != "" {
				body["note"] = strings.TrimSpace(note)
			}
			var resp cliStructuredPlanDTO
			path := "sessions/" + url.PathEscape(sid) + "/plan/steps/" + url.PathEscape(stepID)
			if err := ctx.postJSON(cmd.Context(), path, body, &resp); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), resp)
			}
			if _, err = fmt.Fprintf(cmd.OutOrStdout(), "step %s %s (%s)\n", stepID, action, resp.Plan.State); err != nil {
				return err
			}
			for _, rule := range resp.Plan.Rules {
				if _, err = fmt.Fprintf(cmd.OutOrStdout(), "%s: %s\n", rule.Ref, rule.Text); err != nil {
					return err
				}
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&note, "note", "", "Optional note for the step")
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newPlanCheckCommand(ctx *commandContext) *cobra.Command {
	var value string
	var sessionID string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "check <check-id>",
		Short: "Report that a check's proof ran so Builder HQ can verify evidence",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			checkID := strings.TrimSpace(args[0])
			body := map[string]any{}
			if strings.TrimSpace(value) != "" {
				body["value"] = strings.TrimSpace(value)
			}
			var resp cliStructuredCheckDTO
			path := "sessions/" + url.PathEscape(sid) + "/plan/checks/" + url.PathEscape(checkID)
			if err := ctx.postJSON(cmd.Context(), path, body, &resp); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), resp)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "check %s: %s\n", resp.Check.ID, resp.Check.State)
			return err
		},
	}
	cmd.Flags().StringVar(&value, "value", "", "Optional measured value reported for the check")
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newPlanRunCommand(ctx *commandContext) *cobra.Command {
	var sessionID string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "run <check-id>",
		Short: "Run a check's declared proof command and record its exit code and output",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			checkID := strings.TrimSpace(args[0])
			var checkDTO cliStructuredCheckDTO
			checkPath := "sessions/" + url.PathEscape(sid) + "/plan/checks/" + url.PathEscape(checkID)
			if err := ctx.getJSON(cmd.Context(), checkPath, &checkDTO); err != nil {
				return err
			}
			if checkDTO.Check.Kind != "command" {
				return usageError{fmt.Errorf("check %s has kind %q; only command checks can run", checkID, checkDTO.Check.Kind)}
			}
			proof := strings.TrimSpace(checkDTO.Check.Proof)
			if proof == "" {
				return usageError{fmt.Errorf("check %s has no proof command", checkID)}
			}

			startedAt := time.Now().UTC()
			exitCode, outputTail, reportedValue, runErr := runCheckProofCommand(cmd.Context(), proof, cmd.OutOrStdout(), cmd.ErrOrStderr())
			endedAt := time.Now().UTC()
			if runErr != nil {
				return runErr
			}

			var recorded cliStructuredCheckDTO
			runPath := checkPath + "/runs"
			body := map[string]any{
				"exitCode":   exitCode,
				"startedAt":  startedAt.Format(time.RFC3339Nano),
				"endedAt":    endedAt.Format(time.RFC3339Nano),
				"outputTail": outputTail,
				"value":      reportedValue,
			}
			if err := ctx.postJSON(cmd.Context(), runPath, body, &recorded); err != nil {
				return err
			}
			if jsonOutput {
				if err := writeJSON(cmd.OutOrStdout(), recorded); err != nil {
					return err
				}
			}
			if exitCode != 0 {
				return fmt.Errorf("check %s failed (exit %d)", checkID, exitCode)
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

type syncOutputBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *syncOutputBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *syncOutputBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func runCheckProofCommand(ctx context.Context, proof string, stdout, stderr io.Writer) (int, string, string, error) {
	var execCmd *exec.Cmd
	if runtime.GOOS == "windows" {
		execCmd = process.CommandContext(ctx, "cmd", "/C", proof)
	} else {
		execCmd = process.CommandContext(ctx, "sh", "-c", proof)
	}
	var combined syncOutputBuffer
	execCmd.Stdout = io.MultiWriter(stdout, &combined)
	execCmd.Stderr = io.MultiWriter(stderr, &combined)

	err := execCmd.Run()
	exitCode := 0
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			exitCode = exitErr.ExitCode()
		} else {
			return 1, "", "", err
		}
	}

	rawOut := combined.String()
	reportedValue := extractAOValue(rawOut)
	if len(rawOut) > 8192 {
		rawOut = rawOut[len(rawOut)-8192:]
	}
	return exitCode, rawOut, reportedValue, nil
}

func extractAOValue(output string) string {
	var value string
	scanner := bufio.NewScanner(strings.NewReader(output))
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if strings.HasPrefix(line, "ao-value:") {
			value = strings.TrimSpace(strings.TrimPrefix(line, "ao-value:"))
		}
	}
	return value
}
