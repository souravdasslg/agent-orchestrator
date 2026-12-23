// Fork addition (Specs): spec prose with references shown as named links.
import { Fragment, useMemo } from "react";
import { tokenizeSpecText, type SpecFeatureView } from "../../lib/specs/spec-view";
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
					<Pressable key={i} className="sp-link" onClick={() => onOpen(token.featureId, token.ruleId)}>
						{token.label}
					</Pressable>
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
