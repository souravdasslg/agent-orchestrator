// Fork addition (Specs): unified diff viewer for spec proposals and version comparisons.
import { parsePatchFiles } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import { useMemo } from "react";
import { useUiStore } from "../../stores/ui-store";
import { AO_PIERRE_SURFACE_CSS, PIERRE_HIGHLIGHTER } from "../diffs/pierreTheme";

export function SpecDiffViewer({ patch, path }: { patch: string; path: string }) {
	const resolvedTheme = useUiStore((state) => state.resolvedTheme);
	const parsedFileDiff = useMemo(() => {
		if (!patch.trim()) return null;
		try {
			const files = parsePatchFiles(patch, { cacheKeyPrefix: path, throwOnError: true });
			const first = files[0]?.files[0] ?? null;
			return first && first.hunks.length > 0 ? first : null;
		} catch {
			return null;
		}
	}, [patch, path]);

	const rawLines = useMemo(() => {
		if (!patch.trim()) return [];
		return patch.split("\n");
	}, [patch]);

	if (parsedFileDiff && typeof document !== "undefined" && typeof CSS !== "undefined" && typeof CSS.supports === "function") {
		return (
			<div className="overflow-x-auto rounded-sm border border-border" data-testid="spec-diff-viewer" data-path={path}>
				<FileDiff
					disableWorkerPool
					fileDiff={parsedFileDiff}
					options={{
						diffStyle: "unified",
						preferredHighlighter: PIERRE_HIGHLIGHTER,
						theme: { dark: "github-dark", light: "github-light" },
						themeType: resolvedTheme,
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
				const isHeader = line.startsWith("--- ") || line.startsWith("+++ ") || line.startsWith("@@");
				const kind = isHeader ? "ctx" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx";
				return (
					<div key={idx} className="sp-diff-line" data-kind={kind}>
						<span>{line}</span>
					</div>
				);
			})}
		</div>
	);
}
