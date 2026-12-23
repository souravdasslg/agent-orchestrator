// Fork addition (Specs): the words of a run in the app's language.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { SpecRunInfo } from "../../lib/specs/specs-types";
import type { SpecRunWords } from "./run/SpecRun";

export function useSpecRunWords(kind: SpecRunInfo["kind"] | undefined, started: boolean): SpecRunWords {
	const { t } = useTranslation();
	return useMemo(() => {
		const readable = kind === "readable";
		return {
			title: {
				running: t(readable ? "specs.run.title.readable" : "specs.run.title.running"),
				finished: t(readable ? "specs.run.title.readableDone" : "specs.run.title.finished"),
				stopped: t("specs.run.title.stopped"),
				failed: t("specs.run.title.failed"),
			},
			nothing: { title: t("specs.run.nothing.title"), text: t("specs.run.nothing.text") },
			features: t("specs.run.features"),
			progress: (written, all) => t("specs.run.progress", { written, all }),
			files: (count) => t("specs.run.files", { count }),
			skipped: (count) => t("specs.run.skipped", { count }),
			tokens: (amount) => t("specs.run.tokens", { amount }),
			cost: (amount) => t("specs.run.cost", { amount }),
			rules: (count) => t("specs.count.rules", { count }),
			notWritten: t("specs.run.notWritten"),
			from: t("specs.run.from"),
			usedIn: (features) => t("specs.run.usedIn", { features }),
			fileSkipped: t("specs.run.fileSkipped"),
			reading: (agent, path) => t("specs.run.reading", { agent, path }),
			writing: (agent, feature) => t("specs.run.writing", { agent, feature }),
			status: { waiting: t("specs.run.status.waiting"), lost: t("specs.run.status.lost") },
			notes: {
				offline: (time) => (time ? t("specs.run.note.offlineFor", { time }) : t("specs.run.note.offline")),
				you: (agent) => t("specs.run.note.you", { agent }),
				limit: (agents, time) => (time ? t("specs.run.note.limitFor", { agents, time }) : t("specs.run.note.limit", { agents })),
				lost: (agent) => t("specs.run.note.lost", { agent }),
				quiet: (agent, time) => (time ? t("specs.run.note.quietFor", { agent, time }) : t("specs.run.note.quiet", { agent })),
			},
			answer: t("specs.run.answer"),
			stop: t("specs.run.stop"),
			open: "",
			again: t(started ? "specs.run.goOn" : "specs.run.again"),
			choice: {
				keep: (count, all) => (all ? t("specs.run.keepAll", { count }) : t("specs.run.keep", { count })),
				discard: t("specs.run.discard"),
				take: (feature) => t("specs.run.take", { feature }),
			},
		};
	}, [t, kind, started]);
}
