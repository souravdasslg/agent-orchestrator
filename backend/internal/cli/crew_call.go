package cli

// Fork addition (Crew): `ao crew call <member>` activates a standby member or
// adds a roster member onto an open crew job mid-flight.

import (
	"fmt"
	"net/url"
	"strings"

	"github.com/spf13/cobra"
)

func newCrewCallCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, note string
	var standby, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "call <member>",
		Short: "Call a standby or roster member onto the current crew job",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			var job crewJobDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/jobs/" + url.PathEscape(jobID) + "/call"
			body := map[string]any{
				"memberId": strings.TrimSpace(args[0]),
				"note":     note,
				"standby":  standby,
			}
			if err := ctx.postJSON(cmd.Context(), path, body, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "called %s onto job %s\n", strings.TrimSpace(args[0]), job.ID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringVar(&note, "note", "", "Context note for the called member")
	cmd.Flags().BoolVar(&standby, "standby", false, "Add the member on standby instead of starting immediately")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
