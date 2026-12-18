// Fork addition (Specs): unified diff viewer for spec proposals and version comparisons.
import { parsePatchFiles } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import { useMemo } from "react";
import { AO_PIERRE_SURFACE_CSS } from "../diffs/pierreTheme";

export function SpecDiffViewer({ patch, path }: { patch: string; path: string }) {
	const parsedFileDiff = useMemo(() => {
		if (!patch.trim()) return null;
		try {
			const files = parsePatchFiles(patch);
			return files[0]?.files[0] ?? null;
		} catch {
			return null;
		}
	}, [patch]);

	const rawLines = useMemo(() => {
		if (!patch.trim()) return [];
		return patch
			.split("\n")
			.filter((line) => !line.startsWith("--- ") && !line.startsWith("+++ ") && !line.startsWith("@@"));
	}, [patch]);

	if (parsedFileDiff && typeof document !== "undefined" && typeof CSS !== "undefined" && typeof CSS.supports === "function") {
		const isDark = document.documentElement.classList.contains("dark");
		return (
			<div className="overflow-x-auto rounded-sm border border-border" data-testid="spec-diff-viewer" data-path={path}>
				<FileDiff
					fileDiff={parsedFileDiff}
					options={{
						diffStyle: "unified",
						themeType: isDark ? "dark" : "light",
						unsafeCSS: AO_PIERRE_SURFACE_CSS,
						disableFileHeader: true,
					}}
				/>
			</div>
		);
	}

	return (
		<div className="overflow-x-auto rounded-sm border border-border py-1" data-testid="spec-diff-viewer" data-path={path}>
			{rawLines.map((line, idx) => {
				const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx";
				return (
					<div key={idx} className="sp-diff-line" data-kind={kind}>
						<span>{line}</span>
					</div>
				);
			})}
		</div>
	);
}
