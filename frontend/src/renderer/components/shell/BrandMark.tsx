// Fork addition (Shell). The approved "Tile + name" logo: a 24-unit rounded
// square (rx 6) in currentColor with a masked "B" cutout, paired with
// "Builder HQ" at 15.5px weight 600 tracking -0.45px.
// Fork exception to DESIGN.md: typographic wordmark in the header (approved 9 Dec).

import { useId } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";

const MONOGRAM_LETTER = "B";

export function BrandTile({ size, className }: { size?: number; className?: string }) {
	const rawId = useId();
	const maskId = `ao-bt-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			aria-hidden="true"
			className={cn("inline-block shrink-0 text-foreground", className)}
			style={{ display: "block" }}
		>
			<defs>
				<mask id={maskId}>
					<rect width="24" height="24" fill="#fff" />
					<text
						x="12"
						y="17.6"
						textAnchor="middle"
						fontFamily="var(--font-family-base, -apple-system, BlinkMacSystemFont, system-ui, sans-serif)"
						fontWeight="800"
						fontSize="16"
						fill="#000"
					>
						{MONOGRAM_LETTER}
					</text>
				</mask>
			</defs>
			<rect width="24" height="24" rx="6" fill="currentColor" mask={`url(#${maskId})`} />
		</svg>
	);
}

export function BrandWordmark({ className, onClick }: { className?: string; onClick?: () => void }) {
	const { t } = useTranslation();
	const name = t("shell.brandName", "Builder HQ");
	const content = (
		<span
			role="img"
			aria-label={name}
			data-brand-label=""
			className={cn(
				"inline-flex min-w-0 items-center gap-[7px] text-[15.5px] font-semibold leading-none tracking-[-0.45px] text-foreground",
				className,
			)}
		>
			<BrandTile size={18} />
			<span className="min-w-0 truncate">{name}</span>
		</span>
	);
	if (!onClick) return content;
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={t("shell.goHome", "Go home")}
			className="inline-flex min-w-0 items-center bg-transparent p-0 text-left outline-none"
		>
			{content}
		</button>
	);
}
