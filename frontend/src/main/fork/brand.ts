export const FORK_BRAND_NAME = "Builder HQ";

export function visibleAppName(
	shellEnv: string | undefined,
	isPackaged: boolean,
	fallback: string,
): string {
	const base = shellEnv === "1" ? FORK_BRAND_NAME : fallback;
	return isPackaged ? base : `${base} (dev)`;
}
