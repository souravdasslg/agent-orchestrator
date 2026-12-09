package cli

// Fork addition (Crew): `ao crew handoff <member>` passes the shared-checkout
// pen to another writer and wakes its queued room turns.

import (
	"fmt"
	"strings"

	"github.com/spf13/cobra"
)

func newCrewHandoffCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, taskID, note string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "handoff <member>",
		Short: "Pass the shared-checkout pen to another writer",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			target := strings.TrimSpace(args[0])
			var job crewJobDTO
			body := map[string]any{"toMemberId": target, "taskId": strings.TrimSpace(taskID), "note": note}
			if err := ctx.postCrewJob(cmd.Context(), project, jobFlag, "handoff", body, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			_, err := fmt.Fprintf(cmd.OutOrStdout(), "handed pen to %s on job %s\n", target, job.ID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringVar(&taskID, "task", "", "Optional task id being handed off")
	cmd.Flags().StringVar(&note, "note", "", "Handoff summary note")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
