// Fork addition (Team). Settings > Team: connects Builder HQ to a team program
// on this computer, and shows that program's own settings. What is shared, and
// with whom, is the program's business.
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { teamAddress } from "../../../../lib/team/team-events";
import { findProgram, NoTeamError, teamProgramQuery, useTeamLink } from "../../../../lib/team/team-link";
import { ConfirmDialog } from "../../../ConfirmDialog";
import { BridgePanel } from "../../../fork/BridgePanel";
import { TeamProgramFrame } from "../../../team/TeamProgramFrame";
import { Button } from "../../../ui/button";
import { Input } from "../../../ui/input";

const EXAMPLE = "http://127.0.0.1:47800";

type Problem = "badAddress" | "silent" | "stranger";

export function TeamSection() {
	const { t } = useTranslation();
	const link = useTeamLink((state) => state.link);
	const disconnect = useTeamLink((state) => state.disconnect);
	const [asking, setAsking] = useState(false);

	return (
		<section aria-labelledby="fork-settings-team-heading" data-testid="fork-settings-section-team">
			<header className="bhq-settings-hd">
				<div>
					<h1 id="fork-settings-team-heading">{t("settings.bhq.nav.team")}</h1>
					{link ? <p data-bhq-readout="">{t("team.settings.connectedTo", { name: link.name })}</p> : null}
				</div>
				{link ? (
					<Button type="button" size="sm" variant="secondary" onClick={() => setAsking(true)}>
						{t("team.settings.disconnect")}
					</Button>
				) : null}
			</header>
			{link ? <TeamProgramFrame link={link} urlOf={({ settings }) => settings} /> : <ConnectTeam />}
			{link ? (
				<ConfirmDialog
					open={asking}
					onOpenChange={setAsking}
					title={t("team.settings.disconnectTitle", { name: link.name })}
					description={t("team.settings.disconnectBody")}
					confirmLabel={t("team.settings.disconnect")}
					onConfirm={() => {
						setAsking(false);
						disconnect();
					}}
				/>
			) : null}
		</section>
	);
}

function ConnectTeam() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const keep = useTeamLink((state) => state.keep);
	const [typed, setTyped] = useState("");
	const [problem, setProblem] = useState<Problem>();
	const [busy, setBusy] = useState(false);

	const connect = async (event: FormEvent) => {
		event.preventDefault();
		const address = teamAddress(typed);
		// This app itself is never a team program.
		if (!address || address === teamAddress(window.location.origin)) {
			setProblem("badAddress");
			return;
		}
		setBusy(true);
		setProblem(undefined);
		try {
			const program = await findProgram(address);
			queryClient.setQueryData(teamProgramQuery({ address, name: program.name, projectPages: false }).queryKey, program);
			keep(address, program);
		} catch (error) {
			setProblem(error instanceof NoTeamError ? error.why : "silent");
			setBusy(false);
		}
	};

	return (
		<BridgePanel faceClassName="bhq-settings-pad-face">
			<form onSubmit={(event) => void connect(event)} noValidate>
				<label htmlFor="team-address" className="text-sm font-medium text-foreground">{t("team.settings.connectTitle")}</label>
				<p id="team-address-note" className="mt-0.5 text-control text-muted-foreground">{t("team.settings.connectBody")}</p>
				<div className="mt-4 flex items-center gap-2">
					<Input
						id="team-address"
						className="min-w-0 flex-1 font-mono text-control"
						placeholder={EXAMPLE}
						autoComplete="off"
						spellCheck={false}
						value={typed}
						aria-describedby={problem ? "team-address-note team-address-problem" : "team-address-note"}
						aria-invalid={problem ? true : undefined}
						onChange={(event) => {
							setTyped(event.target.value);
							setProblem(undefined);
						}}
					/>
					<Button type="submit" disabled={busy || !typed.trim()}>
						{t(busy ? "team.settings.connecting" : "team.settings.connect")}
					</Button>
				</div>
				{problem ? (
					<p id="team-address-problem" role="alert" className="mt-2 text-control text-error">{t(`team.settings.${problem}`)}</p>
				) : null}
			</form>
		</BridgePanel>
	);
}
