import { useTranslation } from "react-i18next";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { STANDALONE_WORKSPACE_ID } from "../../types/workspace";

export function ArchivePage({ projectId }: { projectId?: string }) {
	const { t } = useTranslation();
	const needsWorkspaceName = Boolean(projectId && projectId !== STANDALONE_WORKSPACE_ID);
	const workspaces = useWorkspaceQuery({ subscribed: needsWorkspaceName });
	const scope = !projectId
		? t("shell.archive.allProjects")
		: projectId === STANDALONE_WORKSPACE_ID
			? t("shell.archive.quickSessions")
			: (workspaces.data?.find((item) => item.id === projectId)?.name ?? projectId);

	return (
		<main
			className="flex h-full min-h-0 flex-1 flex-col gap-3 bg-background p-6"
			data-testid="shell-archive"
			data-archive-project={projectId ?? ""}
		>
			<h1 className="text-heading font-semibold text-foreground">{t("shell.archive.title")}</h1>
			<p className="text-sm text-muted-foreground">{t("shell.archive.filteredBy", { scope })}</p>
		</main>
	);
}
