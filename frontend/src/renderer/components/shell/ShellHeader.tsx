// Fork addition (Shell). The one header every Builder HQ screen uses: where you
// are on the left, an optional tab strip beside it, actions on the right.

import type { HTMLAttributes, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "@/components/app-icons";
import "./shell-header.css";

export interface ShellHeaderParent {
	label: string;
	onSelect: () => void;
	testId?: string;
}

export interface ShellHeaderProps extends Omit<HTMLAttributes<HTMLElement>, "title" | "children"> {
	title: string;
	titleTestId?: string;
	/** Makes the title a button, for a screen that has a view below its main one. */
	onTitleClick?: () => void;
	titleClickLabel?: string;
	parent?: ShellHeaderParent;
	/** One short status or count line beside the title. */
	meta?: ReactNode;
	tabs?: ReactNode;
	actions?: ReactNode;
}

export function ShellHeader({
	title,
	titleTestId,
	onTitleClick,
	titleClickLabel,
	parent,
	meta,
	tabs,
	actions,
	...rest
}: ShellHeaderProps) {
	const { t } = useTranslation();
	return (
		<header {...rest} className="bhq-hdr">
			<div className="bhq-hdr-lead">
				{parent ? (
					<nav aria-label={t("common.breadcrumb")} className="bhq-hdr-parent">
						<button type="button" data-testid={parent.testId} title={parent.label} onClick={parent.onSelect}>
							{parent.label}
						</button>
						<ChevronRight className="size-icon-sm" aria-hidden="true" />
					</nav>
				) : null}
				<h1 className="bhq-hdr-title" data-testid={titleTestId} title={onTitleClick ? titleClickLabel : title}>
					{onTitleClick ? (
						<button type="button" onClick={onTitleClick}>
							{title}
						</button>
					) : (
						title
					)}
				</h1>
				{meta}
			</div>
			{tabs}
			{actions ? <div className="bhq-hdr-actions">{actions}</div> : null}
		</header>
	);
}
