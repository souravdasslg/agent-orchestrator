// Fork addition (Specs): what a project without specs offers: let agents write them, or write one yourself.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SpecRunOffer } from "../../lib/specs/specs-types";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

const AGENTS = [1, 2, 3];
const AGENT_NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };

export function SpecsStart({
	offer,
	importable,
	busy,
	canMove,
	onWrite,
	onImport,
	onMove,
	onNew,
}: {
	offer: SpecRunOffer | null;
	importable: number;
	busy: boolean;
	canMove: boolean;
	onWrite: (agents: number) => void;
	onImport: () => void;
	onMove: () => void;
	onNew: () => void;
}) {
	const { t } = useTranslation();
	const [chosen, setChosen] = useState<number | null>(null);
	const agents = chosen ?? offer?.agents ?? 1;
	const hasCode = (offer?.codeFiles ?? 0) > 0;
	const text = importable > 0 ? t("specs.empty.importable", { count: importable }) : hasCode || !offer ? t("specs.start.body") : t("specs.start.newBody");

	return (
		<div className="sp-start" data-testid="specs-empty-state">
			<h2>{hasCode || importable > 0 || !offer ? t("specs.start.title") : t("specs.start.newTitle")}</h2>
			<p>{text}</p>
			<div className="sp-start-actions">
				{importable > 0 ? (
					<Button type="button" variant="primary" disabled={busy} data-testid="specs-import" onClick={onImport}>
						{t("specs.action.import")}
					</Button>
				) : null}
				{hasCode ? (
					<Button
						type="button"
						variant={importable > 0 ? "secondary" : "primary"}
						disabled={busy || Boolean(offer?.problem)}
						data-testid="specs-write-from-code"
						onClick={() => onWrite(agents)}
					>
						{t("specs.start.write")}
					</Button>
				) : null}
				<Button type="button" variant={hasCode || importable > 0 ? "secondary" : "primary"} data-testid="specs-write-myself" onClick={onNew}>
					{hasCode || importable > 0 ? t("specs.start.myself") : t("specs.start.first")}
				</Button>
				{canMove && importable === 0 ? (
					<Button type="button" variant="secondary" disabled={busy} data-testid="specs-move-crew-features" onClick={onMove}>
						{t("specs.action.moveCrewFeatures")}
					</Button>
				) : null}
			</div>
			{hasCode && offer ? (
				<div className="sp-start-facts">
					{offer.problem ? (
						<span>{t("specs.start.noAgent")}</span>
					) : (
						<>
							<span>{t("specs.start.codeFiles", { count: offer.codeFiles })}</span>
							<Select value={String(agents)} onValueChange={(v) => setChosen(Number(v))}>
								<SelectTrigger aria-label={t("specs.start.agentsLabel")} data-testid="specs-agents">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{AGENTS.map((n) => (
										<SelectItem key={n} value={String(n)}>
											{t("specs.start.agents", { count: n })}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<span>{AGENT_NAMES[offer.harness ?? ""] ?? offer.harness}</span>
						</>
					)}
				</div>
			) : null}
		</div>
	);
}
