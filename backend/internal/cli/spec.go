package cli

// Fork addition (Specs): CLI commands for proposing feature spec changes.

import (
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"

	"github.com/spf13/cobra"
)

type cliSpecProposalDTO struct {
	Proposal struct {
		ID        string `json:"id"`
		FeatureID string `json:"featureId"`
		RelPath   string `json:"relPath"`
		Kind      string `json:"kind"`
		State     string `json:"state"`
	} `json:"proposal"`
}

func newSpecCommand(ctx *commandContext) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "spec",
		Short: "Propose feature spec additions or changes",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			return cmd.Help()
		},
	}
	cmd.AddCommand(newSpecProposeCommand(ctx))
	return cmd
}

func newSpecProposeCommand(ctx *commandContext) *cobra.Command {
	var featureID string
	var filePath string
	var area string
	var slug string
	var summary string
	var reason string
	var planID string
	var sessionID string
	var jsonOutput bool

	cmd := &cobra.Command{
		Use:   "propose",
		Short: "Propose a new feature spec or edit an existing one",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			if strings.TrimSpace(featureID) == "" {
				return usageError{errors.New("--feature is required (e.g. F-12 or new)")}
			}
			if strings.TrimSpace(filePath) == "" {
				return usageError{errors.New("--file is required (path to Markdown file or '-')")}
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
			body := map[string]any{
				"featureId": strings.TrimSpace(featureID),
				"content":   string(raw),
			}
			if strings.TrimSpace(area) != "" {
				body["area"] = strings.TrimSpace(area)
			}
			if strings.TrimSpace(slug) != "" {
				body["slug"] = strings.TrimSpace(slug)
			}
			if strings.TrimSpace(summary) != "" {
				body["summary"] = strings.TrimSpace(summary)
			}
			if strings.TrimSpace(reason) != "" {
				body["reason"] = strings.TrimSpace(reason)
			}
			if strings.TrimSpace(planID) != "" {
				body["planId"] = strings.TrimSpace(planID)
			}
			var resp cliSpecProposalDTO
			path := "sessions/" + url.PathEscape(sid) + "/specs/propose"
			if err := ctx.postJSON(cmd.Context(), path, body, &resp); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), resp)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "proposal %s (%s %s -> %s)\n", resp.Proposal.ID, resp.Proposal.Kind, resp.Proposal.FeatureID, resp.Proposal.RelPath)
			return err
		},
	}
	cmd.Flags().StringVar(&featureID, "feature", "", "Feature id (e.g. F-12) or 'new'")
	cmd.Flags().StringVar(&filePath, "file", "", "Markdown file path, or '-' to read stdin")
	cmd.Flags().StringVar(&area, "area", "", "Area folder under specs/features/ (for new features)")
	cmd.Flags().StringVar(&slug, "slug", "", "File slug without .md")
	cmd.Flags().StringVar(&summary, "summary", "", "Short commit summary")
	cmd.Flags().StringVar(&reason, "reason", "", "Reason for proposing the change")
	cmd.Flags().StringVar(&planID, "plan", "", "Optional plan id")
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
