package cli

// Fork addition (Crew): `ao crew pr` opens (or records) the crew job's single
// pull request from the job branch (Captain or user only, executed by daemon).

import (
	"fmt"
	"net/url"

	"github.com/spf13/cobra"
)

type crewJobPRDTO struct {
	ID       string `json:"id"`
	Branch   string `json:"branch"`
	PRURL    string `json:"prUrl,omitempty"`
	PRNumber int    `json:"prNumber,omitempty"`
}

//nolint:dupl // distinct Cobra command structure mirroring crew task
func newCrewPRCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, title, bodyText, prURL string
	var draft, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "pr",
		Short: "Push the job branch and open the crew job's single pull request (Captain only)",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, jobID, err := ctx.resolveCrewJob(cmd.Context(), project, jobFlag)
			if err != nil {
				return err
			}
			var job crewJobPRDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/jobs/" + url.PathEscape(jobID) + "/pr"
			req := map[string]any{
				"title": title,
				"body":  bodyText,
				"draft": draft,
				"prUrl": prURL,
			}
			if err := ctx.postJSON(cmd.Context(), path, req, &job); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), job)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "PR %s recorded for job %s (%s)\n", job.PRURL, job.ID, job.Branch)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id (defaults to current crew session's job)")
	cmd.Flags().StringVar(&title, "title", "", "Pull request title (defaults to job title)")
	cmd.Flags().StringVar(&bodyText, "body", "", "Pull request body")
	cmd.Flags().BoolVar(&draft, "draft", false, "Open as a draft pull request")
	cmd.Flags().StringVar(&prURL, "url", "", "Attach an already-opened pull request URL")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
