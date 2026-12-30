// Fork addition (Team). The program's own page while it is running, and a way
// back to it while it is not.
import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TeamProgram } from "../../lib/team/team-events";
import { teamProgramQuery, type TeamLink } from "../../lib/team/team-link";
import { BridgePanel } from "../fork/BridgePanel";
import { Button } from "../ui/button";
import { TeamFrame } from "./TeamFrame";

export function TeamProgramFrame({ link, urlOf, children }: {
	link: TeamLink;
	/** The page to show, or undefined when the program has none. */
	urlOf: (program: TeamProgram) => string | undefined;
	/** Another way on, beside Try again. */
	children?: ReactNode;
}) {
	const { t } = useTranslation();
	const program = useQuery(teamProgramQuery(link));
	const url = program.data && urlOf(program.data);
	if (program.isError) {
		return (
			<BridgePanel faceClassName="bhq-settings-pad-face" data-testid="team-program-closed">
				<div className="flex flex-wrap items-center gap-3">
					<div className="min-w-0 flex-1 basis-60">
						<h2 className="text-sm font-medium text-foreground">{t("team.closed.title", { name: link.name })}</h2>
						<p className="text-control text-muted-foreground">{t("team.closed.body")}</p>
					</div>
					{children}
					<Button type="button" size="sm" variant="secondary" disabled={program.isFetching} onClick={() => void program.refetch()}>
						{t("team.tryAgain")}
					</Button>
				</div>
			</BridgePanel>
		);
	}
	if (url) return <TeamFrame key={url} url={url} title={t("team.settings.frame", { name: link.name })} />;
	return program.data ? <p className="text-control text-muted-foreground">{t("team.settings.noPage", { name: link.name })}</p> : null;
}
