// Fork addition (Shell). Shared helper and React hook for turning on automatic
// CI failure fixes on a session so it leaves Needs you immediately.

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCloudCp } from "../../hooks/useCloudCp";
import { workspaceQueryKeyForHost } from "../../hooks/useWorkspaceQuery";
import { useUiStore } from "../../stores/ui-store";
import type { WorkspaceSession, WorkspaceSummary } from "../../types/workspace";
import { hasTrustedApiBaseUrl } from "../api-client";
import { apiErrorException } from "../api-error-exception";
import { clientForSessionHost } from "../host-clients";
import { sessionUiKey } from "../hosts";
import { usesPreviewWorkspaceData } from "../preview-mode";

export interface EnableAutoInjectTarget {
	sessionId: string;
	hostId?: string;
	cloud?: WorkspaceSession["cloud"];
}

export function updateSessionAutoInjectCI(
	workspaces: WorkspaceSummary[] | undefined,
	sessionId: string,
	autoInjectCI: boolean,
): WorkspaceSummary[] | undefined {
	return workspaces?.map((workspace) => ({
		...workspace,
		sessions: workspace.sessions.map((candidate) =>
			candidate.id === sessionId ? { ...candidate, autoInjectCI } : candidate,
		),
	}));
}

export function useEnableAutoInjectCI() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const { client: cloudClient } = useCloudCp();
	const showGlobalToast = useUiStore((s) => s.showGlobalToast);
	const pendingKeysRef = useRef<Set<string>>(new Set());
	const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());

	const mutation = useMutation({
		mutationFn: async (target: EnableAutoInjectTarget) => {
			if (usesPreviewWorkspaceData && !hasTrustedApiBaseUrl()) return;
			if (target.cloud) {
				await cloudClient.setSessionAutoInjectCI(target.cloud.orgId, target.sessionId, true);
				return;
			}
			const { error, response } = await clientForSessionHost(target.hostId).PATCH(
				"/api/v1/sessions/{sessionId}/auto-inject-ci",
				{
					params: { path: { sessionId: target.sessionId } },
					body: { autoInjectCI: true },
				},
			);
			if (error) {
				throw apiErrorException(error, t("shell.home.fixChecksError", { status: response.status }));
			}
		},
		onMutate: async (target) => {
			const workspaceKey = workspaceQueryKeyForHost(target.hostId);
			await queryClient.cancelQueries({ queryKey: workspaceKey });
			const previous = queryClient.getQueryData<WorkspaceSummary[]>(workspaceKey);
			queryClient.setQueryData<WorkspaceSummary[]>(workspaceKey, (current) =>
				updateSessionAutoInjectCI(current, target.sessionId, true),
			);
			return { previous, workspaceKey };
		},
		onError: (error, _target, context) => {
			if (context?.previous) {
				queryClient.setQueryData(context.workspaceKey, context.previous);
			}
			const message = error instanceof Error ? error.message : t("shell.home.fixChecksError", { status: 0 });
			showGlobalToast(t("shell.home.fixChecks"), message, "error");
		},
		onSettled: (_data, _error, target, context) => {
			const key = sessionUiKey(target.sessionId, target.hostId);
			if (pendingKeysRef.current.delete(key)) {
				setPendingKeys(new Set(pendingKeysRef.current));
			}
			if (context) {
				void queryClient.invalidateQueries({ queryKey: context.workspaceKey });
			}
		},
	});

	return {
		enableForSession: (target: EnableAutoInjectTarget) => {
			const key = sessionUiKey(target.sessionId, target.hostId);
			if (pendingKeysRef.current.has(key)) return;
			pendingKeysRef.current.add(key);
			setPendingKeys(new Set(pendingKeysRef.current));
			mutation.mutate(target);
		},
		isPending: (sessionId: string, hostId?: string) => pendingKeys.has(sessionUiKey(sessionId, hostId)),
	};
}
