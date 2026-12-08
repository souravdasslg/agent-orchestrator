package cli

// Fork addition (Crew): `ao crew` lists a project's crew and starts one
// member's session.

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"
)

// These DTOs mirror the daemon's crew API without importing controller types.
type crewMemberDTO struct {
	ID           string   `json:"id"`
	Role         string   `json:"role"`
	Name         string   `json:"name"`
	Look         string   `json:"look"`
	Description  string   `json:"description"`
	Instructions string   `json:"instructions"`
	CallWhen     []string `json:"callWhen"`
	Access       string   `json:"access"`
	Harness      string   `json:"harness"`
	Model        string   `json:"model"`
	BuiltIn      bool     `json:"builtIn"`
	ImportedFrom string   `json:"importedFrom"`
}

type crewListDTO struct {
	Members []crewMemberDTO `json:"members"`
}

type crewStartRequestDTO struct {
	Prompt string `json:"prompt,omitempty"`
}

type crewStartDTO struct {
	SessionID string `json:"sessionId"`
}

func newCrewCommand(ctx *commandContext) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "crew",
		Short: "List a project's crew and start a member",
		Long: "A project's crew is a set of named agents, each with its own instructions, who know each other.\n" +
			"A started member is an ordinary chat session that knows who it is and who else is on the crew.\n" +
			"The project is --project, else the session's own project, else the one for the current folder.",
	}
	cmd.AddCommand(newCrewListCommand(ctx), newCrewStartCommand(ctx))
	return cmd
}

func newCrewListCommand(ctx *commandContext) *cobra.Command {
	var project string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:     "ls",
		Aliases: []string{"list"},
		Short:   "List the crew in order",
		Args:    usageArgs(cobra.NoArgs),
		RunE: func(cmd *cobra.Command, _ []string) error {
			projectID, crew, err := ctx.fetchCrew(cmd.Context(), project)
			if err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), crew)
			}
			_, _ = fmt.Fprintf(cmd.OutOrStdout(), "crew of %s\n", projectID)
			writer := tabwriter.NewWriter(cmd.OutOrStdout(), 0, 4, 2, ' ', 0)
			_, _ = fmt.Fprintln(writer, "ID\tNAME\tACCESS\tCALL WHEN\tWHAT THEY DO")
			for _, member := range crew.Members {
				name := member.Name
				if member.Role == "captain" {
					name += " (Captain)"
				}
				_, _ = fmt.Fprintf(writer, "%s\t%s\t%s\t%s\t%s\n", member.ID, name, member.Access, orDash(strings.Join(member.CallWhen, ", ")), orDash(member.Description))
			}
			return writer.Flush()
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func newCrewStartCommand(ctx *commandContext) *cobra.Command {
	var project, prompt string
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "start <member>",
		Short: "Start a chat session for one crew member, by id or name",
		Args:  usageArgs(cobra.ExactArgs(1)),
		RunE: func(cmd *cobra.Command, args []string) error {
			projectID, crew, err := ctx.fetchCrew(cmd.Context(), project)
			if err != nil {
				return err
			}
			member, ok := findCrewMember(crew.Members, args[0])
			if !ok {
				return usageError{fmt.Errorf("the crew of %s has no member %q; see `ao crew ls`", projectID, args[0])}
			}
			var res crewStartDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/" + url.PathEscape(member.ID) + "/start"
			if err := ctx.postJSON(cmd.Context(), path, crewStartRequestDTO{Prompt: prompt}, &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "started %s as session %s\n", member.Name, res.SessionID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&prompt, "prompt", "", "First message for the member")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}

func (c *commandContext) fetchCrew(ctx context.Context, explicitProject string) (string, crewListDTO, error) {
	project, err := c.resolveSpawnProject(ctx, explicitProject)
	if err != nil {
		return "", crewListDTO{}, err
	}
	var crew crewListDTO
	if err := c.getJSON(ctx, "projects/"+url.PathEscape(project.ID)+"/crew", &crew); err != nil {
		return "", crewListDTO{}, err
	}
	return project.ID, crew, nil
}

func findCrewMember(members []crewMemberDTO, ref string) (crewMemberDTO, bool) {
	ref = strings.TrimSpace(ref)
	for _, member := range members {
		if member.ID == ref || strings.EqualFold(member.Name, ref) {
			return member, true
		}
	}
	return crewMemberDTO{}, false
}
