// Fork addition (Specs): spec prose with references shown as named links.
import { Fragment, useMemo } from "react";
import { tokenizeSpecText, type SpecFeatureView } from "../../lib/specs/spec-view";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../ui/hover-card";
import { Pressable } from "../ui/pressable";

export type OpenSpec = (featureId: string, ruleId?: string) => void;

export function SpecText({
	text,
	view,
	views,
	onOpen,
}: {
	text: string;
	view: SpecFeatureView;
	views: ReadonlyMap<string, SpecFeatureView>;
	onOpen: OpenSpec;
}) {
	const tokens = useMemo(() => tokenizeSpecText(text, view, views), [text, view, views]);
	return (
		<>
			{tokens.map((token, i) =>
				token.kind === "link" ? (
					<SpecLink key={i} target={token.featureId === view.id ? undefined : views.get(token.featureId)} onClick={() => onOpen(token.featureId, token.ruleId)}>
						{token.label}
					</SpecLink>
				) : token.kind === "code" ? (
					<code key={i} className="sp-code">
						{token.text}
					</code>
				) : (
					<Fragment key={i}>{token.text}</Fragment>
				),
			)}
		</>
	);
}

/** A link to another feature says what that feature does before you go there. */
function SpecLink({ target, onClick, children }: { target?: SpecFeatureView; onClick: () => void; children: string }) {
	const link = (
		<Pressable className="sp-link" onClick={onClick}>
			{children}
		</Pressable>
	);
	if (!target?.summary) return link;
	return (
		<HoverCard openDelay={350}>
			<HoverCardTrigger asChild>{link}</HoverCardTrigger>
			<HoverCardContent className="grid w-72 gap-1 p-3 text-control">
				<span className="font-medium text-foreground">{target.title}</span>
				<span className="text-muted-foreground">{target.summary}</span>
			</HoverCardContent>
		</HoverCard>
	);
}
