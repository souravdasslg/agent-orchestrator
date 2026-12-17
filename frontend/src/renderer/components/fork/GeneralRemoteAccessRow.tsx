import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { apiClient } from "../../lib/api-client";
import { apiErrorException } from "../../lib/api-error-exception";
import { cn } from "../../lib/utils";
import { fetchMobileStatus, mobileStatusQueryKey, tunnelUrl } from "../settings/ConnectMobileContent";
import { SettingsRow } from "../settings/SettingsRow";
import { Switch } from "../ui/switch";

export function GeneralRemoteAccessRow() {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const statusQuery = useQuery({
		queryKey: mobileStatusQueryKey,
		queryFn: fetchMobileStatus,
		staleTime: 60_000,
		retry: false,
	});
	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: mobileStatusQueryKey });
	};
	const toggle = useMutation({
		mutationFn: async (enable: boolean) => {
			const { data, error } = enable
				? await apiClient.POST("/api/v1/mobile/enable")
				: await apiClient.POST("/api/v1/mobile/disable");
			if (error) throw apiErrorException(error);
			return data;
		},
		onSettled: invalidate,
	});
	const status = statusQuery.data;
	const activeUrl = status ? tunnelUrl(status) : undefined;
	const errMessage = toggle.error instanceof Error ? toggle.error.message : null;
	return (
		<SettingsRow
			data-testid="general-remote-access"
			label={t("automations.hook.turnOnRemote")}
			description={
				<span className={cn(errMessage && "text-error")} role={errMessage ? "alert" : undefined}>
					{errMessage ?? (activeUrl ?? t("automations.hook.needsRemote"))}
				</span>
			}
		>
			<Switch
				aria-label={t("automations.hook.turnOnRemote")}
				checked={Boolean(status?.enabled)}
				disabled={toggle.isPending || statusQuery.isLoading}
				onCheckedChange={(next) => toggle.mutate(next)}
			/>
		</SettingsRow>
	);
}
