package cli

// Fork addition (Crew): `ao crew merge-splits` merges approved parallel split
// branches back into the job's shared branch before opening the job PR.

import (
	"fmt"
	"net/url"
	"strings"

	"github.com/spf13/cobra"

	"github.com/aoagents/agent-orchestrator/backend/internal/errors"
)

type crewSplitConflictDTO struct {
	MemberID string   `json:"memberId"`
	Branch   string   `json:"branch"`
	Files    []string `json:"files"`
}

type crewMergeSplitsDTO struct {
	Merged    []string               `json:"merged"`
	Conflicts []crewSplitConflictDTO `json:"conflicts,omitempty"`
}

func newCrewMergeSplitsCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "merge-splits",
		Short: "Merge approved parallel split branches back into the job branch",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			var res crewMergeSplitsDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/jobs/" + url.PathEscape(jobID) + "/merge-splits"
			if err := ctx.postJSON(cmd.Context(), path, map[string]any{}, &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			if len(res.Merged) > 0 {
				_, _ = fmt.Fprintf(cmd.OutOrStdout(), "merged: %s\n", strings.Join(res.Merged, ", "))
			}
			if len(res.Conflicts) > 0 {
				for _, cf := range res.Conflicts {
					_, _ = fmt.Fprintf(cmd.ErrOrStderr(), "conflict on %s (%s): %s\n", cf.Branch, cf.MemberID, strings.Join(cf.Files, ", "))
				}
				return errors.Errorf("%d split branch(es) had merge conflicts", len(res.Conflicts))
			}
			if len(res.Merged) == 0 {
				_, _ = fmt.Fprintln(cmd.OutOrStdout(), "no unmerged split branches")
			}
			return nil
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
