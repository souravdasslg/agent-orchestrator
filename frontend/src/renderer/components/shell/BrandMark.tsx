// Fork addition (Shell). The approved "Tile + name" logo: a 24-unit rounded
// square (rx 6) in currentColor with an outlined Geist 800 "B" cutout (identical
// to frontend/assets/fork/brand/mark.svg), paired with "Builder HQ" at 15.5px
// weight 600 tracking -0.45px.
// Fork exception to DESIGN.md: typographic wordmark in the header (approved 9 Dec).

import { useTranslation } from "react-i18next";
import { cn } from "../../lib/utils";

/** Outlined 24x24 rounded tile with Geist weight 800 (OFL) "B" cutout; matches frontend/assets/fork/brand/mark.svg. */
export const BRAND_MARK_PATH =
	"M6 0H18A6 6 0 0 1 24 6V18A6 6 0 0 1 18 24H6A6 6 0 0 1 0 18V6A6 6 0 0 1 6 0ZM7.235 17.6L7.235 6.24L11.831 6.24Q13.975 6.24 15.13 6.982Q16.285 7.725 16.285 9.335Q16.285 10.032 16.01 10.541Q15.735 11.05 15.194 11.349Q14.653 11.648 13.875 11.725L13.872 11.731Q15.303 11.847 16.034 12.559Q16.765 13.271 16.765 14.467Q16.765 16.058 15.616 16.829Q14.467 17.6 12.343 17.6ZM10.019 15.411L12.176 15.411Q12.96 15.411 13.464 15.091Q13.968 14.771 13.968 14.106Q13.968 13.44 13.47 13.109Q12.973 12.778 12.176 12.778L10.019 12.778ZM10.019 10.871L11.728 10.871Q12.515 10.871 13.002 10.565Q13.488 10.259 13.488 9.655Q13.488 9.015 13.013 8.722Q12.538 8.429 11.728 8.429L10.019 8.429Z";

export function BrandTile({ size, className }: { size?: number; className?: string }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			aria-hidden="true"
			className={cn("inline-block shrink-0 text-foreground", className)}
			style={{ display: "block" }}
		>
			<path fill="currentColor" fillRule="evenodd" d={BRAND_MARK_PATH} />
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
				"inline-flex min-w-0 items-center gap-[7px] text-subtitle font-semibold leading-none tracking-[-0.45px] text-foreground",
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
