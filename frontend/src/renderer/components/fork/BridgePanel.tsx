import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../../lib/utils";

export type BridgePanelTone = "default" | "on" | "amber" | "ok" | "hot";

export function BridgePanel({
	tone = "default",
	faceClassName,
	className,
	children,
	...props
}: ComponentPropsWithoutRef<"div"> & {
	tone?: BridgePanelTone;
	faceClassName?: string;
	children: ReactNode;
}) {
	return (
		<div data-bhq-panel="" data-bhq-tone={tone} className={cn("relative flex", className)} {...props}>
			<div data-bhq-panel-face="" className={cn("relative min-w-0 flex-1", faceClassName)}>
				{children}
			</div>
		</div>
	);
}
