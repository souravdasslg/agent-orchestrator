import { useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { ProjectHeader } from "./ProjectHeader";

export function ProjectSettingsPage({ projectId }: { projectId: string }) {
	const { t } = useTranslation();
	const workspaces = useWorkspaceQuery();
	const workspace = workspaces.data?.find((item) => item.id === projectId);
	const error = workspaces.error;

	return (
		<div
			className="flex h-full min-h-0 flex-1 flex-col bg-background"
			data-testid="shell-project-settings"
			data-project-id={projectId}
		>
			<ProjectHeader projectId={projectId} activeTab="settings" />
			<main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-6">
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
		</div>
	);
}

export function ProjectSettingsRoutePage() {
	const { projectId } = useParams({ from: "/_shell/projects/$projectId_/settings" });
	return <ProjectSettingsPage projectId={projectId} />;
}
