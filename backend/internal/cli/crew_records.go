package cli

// Fork addition (Crew): CLI commands for PM project records — decisions (D-n),
// changes (C-n), features (F-n), and explicit export to docs/crew/.

import (
	"cmp"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"
	"gopkg.in/yaml.v3"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

type crewRecordDTO struct {
	ID              string   `json:"id"`
	Code            string   `json:"code"`
	Kind            string   `json:"kind"`
	Number          int      `json:"number"`
	Title           string   `json:"title"`
	Status          string   `json:"status"`
	Rationale       string   `json:"rationale,omitempty"`
	DecidedBy       string   `json:"decidedBy,omitempty"`
	SourceMessageID string   `json:"sourceMessageId,omitempty"`
	DoneWhen        []string `json:"doneWhen"`
	PRURL           string   `json:"prUrl,omitempty"`
}

type crewRecordsListDTO struct {
	Records []crewRecordDTO `json:"records"`
}

type crewExportDTO struct {
	Files []string `json:"files"`
}

func newCrewDecideCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, title, why, by, sourceMsg, status string
	var rejected, features []string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "decide",
		Short: "Record a product or technical decision (D-n)",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var rec crewRecordDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/records"
			body := map[string]any{
				"kind":            "decision",
				"title":           title,
				"status":          status,
				"rationale":       why,
				"rejected":        rejected,
				"decidedBy":       by,
				"sourceMessageId": sourceMsg,
				"jobId":           jobFlag,
				"featureRefs":     features,
			}
			if err := ctx.postJSON(cmd.Context(), path, body, &rec); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), rec)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "recorded %s (%s): %s\n", rec.Code, rec.Status, rec.Title)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id")
	cmd.Flags().StringVar(&title, "title", "", "Decision title")
	cmd.Flags().StringVar(&why, "why", "", "Rationale")
	cmd.Flags().StringVar(&status, "status", "", "Status: proposed, decided, or superseded")
	cmd.Flags().StringVar(&by, "by", "crew", "Who decided: user or crew")
	cmd.Flags().StringVar(&sourceMsg, "source-msg", "", "Source room message id (required when --by user)")
	cmd.Flags().StringArrayVar(&rejected, "rejected", nil, "Option turned down (repeatable)")
	cmd.Flags().StringArrayVar(&features, "feature", nil, "Linked feature ref, e.g. F-1 (repeatable)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewChangeCommand(ctx *commandContext) *cobra.Command {
	var project, jobFlag, title, kind, prURL string
	var features []string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "change",
		Short: "Record a user-facing change or scope change request (C-n)",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var rec crewRecordDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/records"
			body := map[string]any{
				"kind":        "change",
				"title":       title,
				"status":      kind,
				"jobId":       jobFlag,
				"prUrl":       prURL,
				"featureRefs": features,
			}
			if err := ctx.postJSON(cmd.Context(), path, body, &rec); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), rec)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "recorded %s (%s): %s\n", rec.Code, rec.Status, rec.Title)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Job id")
	cmd.Flags().StringVar(&title, "title", "", "Change summary")
	cmd.Flags().StringVar(&kind, "kind", "changed", "Kind: added, changed, fixed, removed, requested, deferred, or dropped")
	cmd.Flags().StringVar(&prURL, "pr", "", "Linked PR URL")
	cmd.Flags().StringArrayVar(&features, "feature", nil, "Linked feature ref (repeatable)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewFeatureCommand(ctx *commandContext) *cobra.Command {
	var project, id, title, status, bodyText string
	var doneWhen []string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "feature",
		Short: "Create or update a project feature (F-n)",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var rec crewRecordDTO
			if strings.TrimSpace(id) != "" {
				path := "projects/" + url.PathEscape(projectID) + "/crew/records/" + url.PathEscape(strings.TrimSpace(id))
				body := map[string]any{}
				if title != "" {
					body["title"] = title
				}
				if status != "" {
					body["status"] = status
				}
				if bodyText != "" {
					body["body"] = bodyText
				}
				if len(doneWhen) > 0 {
					body["doneWhen"] = doneWhen
				}
				err = ctx.patchJSON(cmd.Context(), path, body, &rec)
			} else {
				path := "projects/" + url.PathEscape(projectID) + "/crew/records"
				body := map[string]any{
					"kind":     "feature",
					"title":    title,
					"status":   status,
					"body":     bodyText,
					"doneWhen": doneWhen,
				}
				err = ctx.postJSON(cmd.Context(), path, body, &rec)
			}
			if err != nil {
				// Once a project has moved its features to specs, route `ao crew feature` through spec_propose.
				var apiErr apiResponseError
				sessionID := strings.TrimSpace(os.Getenv("AO_SESSION_ID"))
				if sessionID != "" && errors.As(err, &apiErr) && apiErr.ErrorBody.Code == "CREW_FEATURES_MOVED_TO_SPECS" {
					return ctx.proposeFeatureSpec(cmd, sessionID, projectID, id, title, status, bodyText, doneWhen, jsonOutput)
				}
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), rec)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "recorded %s (%s): %s\n", rec.Code, rec.Status, rec.Title)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&id, "id", "", "Existing feature record id to update")
	cmd.Flags().StringVar(&title, "title", "", "Feature title")
	cmd.Flags().StringVar(&status, "status", "idea", "Status: idea, planned, building, shipped, changed, or retired")
	cmd.Flags().StringVar(&bodyText, "body", "", "One-line summary or details")
	cmd.Flags().StringArrayVar(&doneWhen, "done-when", nil, "Done-when check (repeatable)")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

// proposeFeatureSpec proposes the feature as a spec, with the project's next feature id when id names none.
func (c *commandContext) proposeFeatureSpec(cmd *cobra.Command, sessionID, projectID, id, title, status, bodyText string, doneWhen []string, jsonOutput bool) error {
	featureID := cmp.Or(strings.TrimSpace(id), "new")
	frontmatterID := featureID
	if strings.EqualFold(featureID, "new") {
		var tree struct {
			HighestFeatureID int `json:"highestFeatureId"`
		}
		if err := c.getJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/specs", &tree); err != nil {
			return err
		}
		frontmatterID = domain.CrewRecordCode(domain.CrewRecordFeature, tree.HighestFeatureID+1)
	}
	frontmatter, err := yaml.Marshal(struct {
		ID     string `yaml:"id"`
		Title  string `yaml:"title"`
		Status string `yaml:"status"`
		Owner  string `yaml:"owner"`
	}{
		ID:     frontmatterID,
		Title:  strings.TrimSpace(title),
		Status: cmp.Or(strings.TrimSpace(status), "idea"),
		Owner:  domain.CrewPMID,
	})
	if err != nil {
		return err
	}
	var md strings.Builder
	md.WriteString("---\n")
	md.Write(frontmatter)
	md.WriteString("---\n\n")
	if strings.TrimSpace(bodyText) != "" {
		md.WriteString("## Why\n\n" + strings.TrimSpace(bodyText) + "\n\n")
	}
	if len(doneWhen) > 0 {
		md.WriteString("## Requirements\n\n")
		for i, line := range doneWhen {
			fmt.Fprintf(&md, "- R-%d %s\n", i+1, strings.TrimSpace(line))
		}
	}
	var prop cliSpecProposalDTO
	if err := c.postJSON(cmd.Context(), "sessions/"+url.PathEscape(sessionID)+"/specs/propose", map[string]any{
		"featureId": featureID,
		"content":   md.String(),
		"summary":   strings.TrimSpace(title),
	}, &prop); err != nil {
		return err
	}
	if jsonOutput {
		return writeJSON(cmd.OutOrStdout(), prop)
	}
	_, err = fmt.Fprintf(cmd.OutOrStdout(), "proposed spec %s (%s -> %s)\n", prop.Proposal.ID, prop.Proposal.FeatureID, prop.Proposal.RelPath)
	return err
}

func newCrewListRecordsCommand(ctx *commandContext, use, kind, short string) *cobra.Command {
	var project, status string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   use,
		Short: short,
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			query := url.Values{}
			query.Set("kind", kind)
			if status != "" {
				query.Set("status", status)
			}
			var res crewRecordsListDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/records?" + query.Encode()
			if err := ctx.getJSON(cmd.Context(), path, &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			writer := tabwriter.NewWriter(cmd.OutOrStdout(), 0, 4, 2, ' ', 0)
			_, _ = fmt.Fprintln(writer, "CODE\tSTATUS\tTITLE")
			for _, rec := range res.Records {
				_, _ = fmt.Fprintf(writer, "%s\t%s\t%s\n", rec.Code, rec.Status, rec.Title)
			}
			return writer.Flush()
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&status, "status", "", "Optional status filter")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewExportCommand(ctx *commandContext) *cobra.Command {
	var project string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "export",
		Short: "Export PM records to <project>/docs/crew/",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var res crewExportDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/records/export"
			if err := ctx.postJSON(cmd.Context(), path, map[string]any{}, &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			for _, f := range res.Files {
				_, _ = fmt.Fprintln(cmd.OutOrStdout(), f)
			}
			return nil
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
