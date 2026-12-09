package cli

// Fork addition (Crew): CLI commands for crew rules, pinned context, crew
// memory (`rules`, `context`, `memory`, `remember`), and copying a crew
// between projects (`copy`).

import (
	"fmt"
	"net/url"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"
)

type crewContextItemDTO struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Target   string `json:"target"`
	Note     string `json:"note,omitempty"`
	LinkKind string `json:"linkKind,omitempty"`
}

type crewProfileDTO struct {
	Instructions string               `json:"instructions"`
	Context      []crewContextItemDTO `json:"context"`
	UpdatedAt    string               `json:"updatedAt,omitempty"`
}

type crewMemoryNoteDTO struct {
	ID               string `json:"id"`
	ProjectID        string `json:"projectId"`
	Number           int    `json:"number"`
	Code             string `json:"code"`
	Text             string `json:"text"`
	Source           string `json:"source"`
	SourceRecordID   string `json:"sourceRecordId,omitempty"`
	SourceRecordCode string `json:"sourceRecordCode,omitempty"`
	JobID            string `json:"jobId,omitempty"`
	Pinned           bool   `json:"pinned"`
	Archived         bool   `json:"archived"`
	CreatedAt        string `json:"createdAt"`
	UpdatedAt        string `json:"updatedAt"`
}

type crewMemoryListDTO struct {
	Notes []crewMemoryNoteDTO `json:"notes"`
}

type crewCopyResponseDTO struct {
	Members []crewMemberDTO `json:"members"`
	Profile crewProfileDTO  `json:"profile"`
}

func newCrewRulesCommand(ctx *commandContext) *cobra.Command {
	var project string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "rules",
		Short: "Show this project's crew rules",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var prof crewProfileDTO
			if err := ctx.getJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/crew/profile", &prof); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), prof)
			}
			if strings.TrimSpace(prof.Instructions) == "" {
				_, err = fmt.Fprintf(cmd.OutOrStdout(), "No crew rules set for %s.\n", projectID)
				return err
			}
			_, err = fmt.Fprintln(cmd.OutOrStdout(), prof.Instructions)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewContextCommand(ctx *commandContext) *cobra.Command {
	var project string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "context",
		Short: "List files and links pinned to this project's crew",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var prof crewProfileDTO
			if err := ctx.getJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/crew/profile", &prof); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), prof.Context)
			}
			if len(prof.Context) == 0 {
				_, err = fmt.Fprintf(cmd.OutOrStdout(), "No pinned context for %s.\n", projectID)
				return err
			}
			tw := tabwriter.NewWriter(cmd.OutOrStdout(), 0, 0, 2, ' ', 0)
			for _, item := range prof.Context {
				_, _ = fmt.Fprintf(tw, "%s\t%s\t%s\t%s\n", item.Kind, item.Title, item.Target, item.Note)
			}
			return tw.Flush()
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewMemoryCommand(ctx *commandContext) *cobra.Command {
	var project string
	var includeArchived bool
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "memory",
		Short: "List crew memory notes (M-n)",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			path := "projects/" + url.PathEscape(projectID) + "/crew/memory"
			if includeArchived {
				path += "?archived=1"
			}
			var list crewMemoryListDTO
			if err := ctx.getJSON(cmd.Context(), path, &list); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), list)
			}
			if len(list.Notes) == 0 {
				_, err = fmt.Fprintf(cmd.OutOrStdout(), "No crew memory notes for %s.\n", projectID)
				return err
			}
			tw := tabwriter.NewWriter(cmd.OutOrStdout(), 0, 0, 2, ' ', 0)
			for _, note := range list.Notes {
				src := note.Source
				if note.SourceRecordCode != "" {
					src += " · " + note.SourceRecordCode
				}
				flags := ""
				if note.Pinned {
					flags = "pinned"
				}
				if note.Archived {
					if flags != "" {
						flags += ","
					}
					flags += "archived"
				}
				_, _ = fmt.Fprintf(tw, "%s\t%s\t%s\t%s\n", note.Code, src, flags, note.Text)
			}
			return tw.Flush()
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&includeArchived, "archived", false, "Include archived notes")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewRememberCommand(ctx *commandContext) *cobra.Command {
	var project, fromRecord, jobFlag string
	var pinned, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "remember <text>",
		Short: "Add a crew memory note (PM or user)",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			text := strings.TrimSpace(args[0])
			if text == "" {
				return usageError{fmt.Errorf("memory note text is required")}
			}
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			body := map[string]any{
				"text":   text,
				"pinned": pinned,
			}
			if strings.TrimSpace(fromRecord) != "" {
				body["sourceRecordId"] = strings.TrimSpace(fromRecord)
			}
			if strings.TrimSpace(jobFlag) != "" {
				body["jobId"] = strings.TrimSpace(jobFlag)
			}
			var note crewMemoryNoteDTO
			if err := ctx.postJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/crew/memory", body, &note); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), note)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "remembered %s: %s\n", note.Code, note.Text)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&fromRecord, "from", "", "Optional PM record id or code (e.g. D-3)")
	cmd.Flags().StringVar(&jobFlag, "job", "", "Optional job id")
	cmd.Flags().BoolVar(&pinned, "pin", false, "Pin this note so it always reaches every member")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewCopyCommand(ctx *commandContext) *cobra.Command {
	var project, fromProject string
	var members, rules, contextFlag, jsonOutput bool
	cmd := &cobra.Command{
		Use:   "copy",
		Short: "Copy crew members, rules, or context from another project",
		Args:  usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			fromProject = strings.TrimSpace(fromProject)
			if fromProject == "" {
				return usageError{fmt.Errorf("--from <project> is required")}
			}
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			parts := make([]string, 0, 3)
			if members {
				parts = append(parts, "members")
			}
			if rules {
				parts = append(parts, "rules")
			}
			if contextFlag {
				parts = append(parts, "context")
			}
			if len(parts) == 0 {
				parts = []string{"members", "rules", "context"}
			}
			var res crewCopyResponseDTO
			body := map[string]any{
				"fromProjectId": fromProject,
				"parts":         parts,
			}
			if err := ctx.postJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/crew/copy", body, &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "copied %s from %s into %s (%d members, %d pinned context items)\n",
				strings.Join(parts, ", "), fromProject, projectID, len(res.Members), len(res.Profile.Context))
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Destination project id")
	cmd.Flags().StringVar(&fromProject, "from", "", "Source project id")
	cmd.Flags().BoolVar(&members, "members", false, "Copy crew members")
	cmd.Flags().BoolVar(&rules, "rules", false, "Copy crew rules")
	cmd.Flags().BoolVar(&contextFlag, "context", false, "Copy pinned context items")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
