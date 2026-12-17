import { useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";

export function ProjectSettingsPage({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery();
	const workspace = workspaces.data?.find((item) => item.id === projectId);
	const error = workspaces.error;

	return (
		<main
			className="flex h-full min-h-0 flex-1 flex-col gap-3 bg-background p-6"
			data-testid="shell-project-settings"
			data-project-id={projectId}
		>
			<h1 className="text-heading font-semibold text-foreground">
				{workspace ? workspace.name : t("shell.projectSettings.title")}
			</h1>
			{workspace ? (
				<p className="text-sm text-muted-foreground">{t("shell.projectSettings.title")}</p>
			) : (
				<p className="text-sm text-muted-foreground" role={error ? "alert" : "status"}>
					{error instanceof Error
						? error.message
						: workspaces.isLoading
							? t("shell.projectSettings.loading")
							: t("shell.projectSettings.notFound")}
				</p>
			)}
		</main>
	);
}

export function ProjectSettingsRoutePage() {
	const { projectId } = useParams({ from: "/_shell/projects/$projectId_/settings" });
	return <ProjectSettingsPage projectId={projectId} />;
}
