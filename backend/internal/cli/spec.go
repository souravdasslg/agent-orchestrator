package cli

// Fork addition (Specs): CLI commands for reading, proposing and importing feature specs.

import (
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"

	"github.com/aoagents/agent-orchestrator/backend/internal/specs"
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
		Short: "Read feature specs and propose changes to them",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			return cmd.Help()
		},
	}
	cmd.AddCommand(newSpecListCommand(ctx), newSpecShowCommand(ctx), newSpecProposeCommand(ctx), newSpecImportCommand(ctx), newSpecGenerateCommand(ctx))
	return cmd
}

func newSpecListCommand(ctx *commandContext) *cobra.Command {
	var sessionID, words string
	var files []string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "list",
		Short: "List the feature specs of this session's project, or find the rules about words or files",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			var resp struct {
				Specs []specs.SpecOutline `json:"specs"`
			}
			query := url.Values{}
			if words != "" {
				query.Set("query", words)
			}
			if len(files) > 0 {
				query.Set("files", strings.Join(files, ","))
			}
			path := "sessions/" + url.PathEscape(sid) + "/specs"
			if len(query) > 0 {
				path += "?" + query.Encode()
			}
			if err := ctx.getJSON(cmd.Context(), path, &resp); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), resp)
			}
			if words != "" || len(files) > 0 {
				return printFoundRules(cmd.OutOrStdout(), resp.Specs)
			}
			out := tabwriter.NewWriter(cmd.OutOrStdout(), 0, 4, 2, ' ', 0)
			for _, spec := range resp.Specs {
				if _, err := fmt.Fprintf(out, "%s\t%s\t%s\t%s\t%d rules\n", spec.FeatureID, spec.Title, spec.Area, spec.Status, spec.Rules); err != nil {
					return err
				}
			}
			return out.Flush()
		},
	}
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	cmd.Flags().StringVarP(&words, "query", "q", "", "Words to look for in the rules")
	cmd.Flags().StringSliceVar(&files, "file", nil, "File or folder whose rules to find (repeatable)")
	return cmd
}

func printFoundRules(out io.Writer, found []specs.SpecOutline) error {
	if len(found) == 0 {
		_, err := fmt.Fprintln(out, "no rules found")
		return err
	}
	for _, spec := range found {
		if _, err := fmt.Fprintf(out, "%s %s\n", spec.FeatureID, spec.Title); err != nil {
			return err
		}
		for _, rule := range spec.Matches {
			if _, err := fmt.Fprintf(out, "  %s %s\n", rule.ID, rule.Text); err != nil {
				return err
			}
		}
	}
	return nil
}

func newSpecGenerateCommand(ctx *commandContext) *cobra.Command {
	var project string
	var agents int
	var readable bool
	cmd := &cobra.Command{
		Use:   "generate",
		Short: "Let agents write specs from the project's code; you decide in the app what is saved",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			if agents < 0 || agents > 3 {
				return usageError{errors.New("--agents must be 1, 2 or 3")}
			}
			body := map[string]any{"agents": agents}
			if readable {
				body["kind"] = "readable"
			}
			var resp struct {
				Run struct {
					ID         string `json:"id"`
					FilesFound int    `json:"filesFound"`
				} `json:"run"`
			}
			if err := ctx.postJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/specs/runs", body, &resp); err != nil {
				return err
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "started %s; watch it in the Specs tab of %s\n", resp.Run.ID, projectID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().IntVar(&agents, "agents", 0, "Most agents at once, 1 to 3 (default fits the project)")
	cmd.Flags().BoolVar(&readable, "readable", false, "Add a short version to specs that lack one, instead of writing new ones")
	return cmd
}

func newSpecShowCommand(ctx *commandContext) *cobra.Command {
	var sessionID string
	var rules []string
	var full, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "show <F-n>",
		Short: "Print the short version of a feature spec, some of its exact rules, or all of it",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			sid, err := resolvePlanSessionID(sessionID)
			if err != nil {
				return err
			}
			var spec specs.SpecText
			path := "sessions/" + url.PathEscape(sid) + "/specs/" + url.PathEscape(strings.TrimSpace(args[0]))
			if full {
				path += "?full=true"
			} else if len(rules) > 0 {
				path += "?rules=" + url.QueryEscape(strings.Join(rules, ","))
			}
			if err := ctx.getJSON(cmd.Context(), path, &spec); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), spec)
			}
			_, err = io.WriteString(cmd.OutOrStdout(), spec.Content)
			return err
		},
	}
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	cmd.Flags().StringSliceVar(&rules, "rules", nil, "Rules whose exact text to print, like R-3,R-7")
	cmd.Flags().BoolVar(&full, "full", false, "Print the whole Markdown text")
	return cmd
}

func newSpecImportCommand(ctx *commandContext) *cobra.Command {
	var project string
	var from string
	cmd := &cobra.Command{
		Use:   "import",
		Short: "Import spec files into a project that has no specs yet",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			input := specs.ImportSpecsInput{}
			if from != "" {
				if input.Files, err = specs.ReadSpecFiles(from); err != nil {
					return err
				}
				if len(input.Files) == 0 {
					return usageError{fmt.Errorf("no spec files found under %s", filepath.Join(from, "specs", "features"))}
				}
			}
			var resp specs.ImportSpecsResult
			if err := ctx.postJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/specs/import", input, &resp); err != nil {
				return err
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "imported %d specs into %s\n", resp.ImportedCount, resp.ProjectID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&from, "from", "", "Folder that holds specs/features/<area>/<name>.md (defaults to the project folder)")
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
	cmd.Flags().StringVar(&area, "area", "", "Area the feature belongs to (for new features)")
	cmd.Flags().StringVar(&slug, "slug", "", "Short name for the path (defaults from the title)")
	cmd.Flags().StringVar(&summary, "summary", "", "What changed, in a few words")
	cmd.Flags().StringVar(&reason, "reason", "", "Reason for proposing the change")
	cmd.Flags().StringVar(&planID, "plan", "", "Optional plan id")
	cmd.Flags().StringVar(&sessionID, "session", "", "Session id (defaults to AO_SESSION_ID)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
