package cli

// Fork addition (Crew): `ao crew` lists a project's crew and starts one
// member's session.

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"
	"text/tabwriter"

	"github.com/spf13/cobra"

	"github.com/aoagents/agent-orchestrator/backend/internal/domain"
)

// These DTOs mirror the daemon's crew API without importing controller types.
type crewMemberDTO struct {
	ID           string            `json:"id"`
	Role         domain.CrewRole   `json:"role"`
	Name         string            `json:"name"`
	Look         string            `json:"look"`
	Description  string            `json:"description"`
	Instructions string            `json:"instructions"`
	CallWhen     []string          `json:"callWhen"`
	Access       domain.CrewAccess `json:"access"`
	Harness      string            `json:"harness,omitempty"`
	Model        string            `json:"model,omitempty"`
	ImportedFrom string            `json:"importedFrom,omitempty"`
}

type crewListDTO struct {
	Members []crewMemberDTO `json:"members"`
}

type crewStartRequestDTO struct {
	Prompt string `json:"prompt,omitempty"`
}

type crewStartDTO struct {
	SessionID string `json:"sessionId"`
	MemberID  string `json:"memberId"`
	Name      string `json:"name"`
}

func newCrewCommand(ctx *commandContext) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "crew",
		Short: "List a project's crew and start a member",
		Long: "A project's crew is a set of named agents, each with its own instructions, who know each other.\n" +
			"A started member is an ordinary chat session that knows who it is and who else is on the crew.\n" +
			"The project is --project or AO_PROJECT_ID, else the session's own project, else the one for the current folder.",
	}
	cmd.AddCommand(
		newCrewListCommand(ctx),
		newCrewStartCommand(ctx),
		newCrewJobCommand(ctx),
		newCrewPlanCommand(ctx),
		newCrewSayCommand(ctx),
		newCrewAskCommand(ctx),
		newCrewRoomCommand(ctx),
		newCrewTaskCommand(ctx),
		newCrewStatusCommand(ctx),
		newCrewHandoffCommand(ctx),
		newCrewCallCommand(ctx),
		newCrewPRCommand(ctx),
		newCrewMergeSplitsCommand(ctx),
		newCrewDoneCommand(ctx),
		newCrewDecideCommand(ctx),
		newCrewChangeCommand(ctx),
		newCrewFeatureCommand(ctx),
		newCrewListRecordsCommand(ctx, "decisions", "decision", "List project decisions (D-n)"),
		newCrewListRecordsCommand(ctx, "changes", "change", "List project changes (C-n)"),
		newCrewListRecordsCommand(ctx, "features", "feature", "List project features (F-n)"),
		newCrewExportCommand(ctx),
		newCrewRulesCommand(ctx),
		newCrewContextCommand(ctx),
		newCrewMemoryCommand(ctx),
		newCrewRememberCommand(ctx),
		newCrewCopyCommand(ctx),
	)
	return cmd
}

// crewProjectID is the project a crew command is for. A project named by
// --project or AO_PROJECT_ID is sent as it is: the daemon answers for one it
// doesn't know.
func (c *commandContext) crewProjectID(ctx context.Context, explicit string) (string, error) {
	for _, id := range []string{explicit, os.Getenv("AO_PROJECT_ID")} {
		if id = strings.TrimSpace(id); id != "" {
			return id, nil
		}
	}
	project, err := c.resolveSpawnProject(ctx, "")
	return project.ID, err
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
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var crew crewListDTO
			if err := ctx.getJSON(cmd.Context(), "projects/"+url.PathEscape(projectID)+"/crew", &crew); err != nil {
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
				if member.Role == domain.CrewRoleCaptain {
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
			projectID, err := ctx.crewProjectID(cmd.Context(), project)
			if err != nil {
				return err
			}
			var res crewStartDTO
			path := "projects/" + url.PathEscape(projectID) + "/crew/" + url.PathEscape(strings.TrimSpace(args[0])) + "/start"
			if err := ctx.postJSON(cmd.Context(), path, crewStartRequestDTO{Prompt: prompt}, &res); err != nil {
				return err
			}
			if jsonOutput {
				return writeJSON(cmd.OutOrStdout(), res)
			}
			_, err = fmt.Fprintf(cmd.OutOrStdout(), "started %s as session %s\n", res.Name, res.SessionID)
			return err
		},
	}
	cmd.Flags().StringVarP(&project, "project", "p", "", "Project id")
	cmd.Flags().StringVar(&prompt, "prompt", "", "First message for the member")
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "Print JSON")
	return cmd
}
