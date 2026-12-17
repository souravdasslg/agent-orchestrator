import { useQuery } from "@tanstack/react-query";
import { useStayAwake } from "../../hooks/useStayAwake";
import { KeepAwakeRow, fetchMobileStatus, mobileStatusQueryKey } from "../settings/ConnectMobileContent";
import { GeneralRemoteAccessRow } from "./GeneralRemoteAccessRow";

export function GeneralStayAwakeRow() {
	const stayAwake = useStayAwake(true);
	const statusQuery = useQuery({
		queryKey: mobileStatusQueryKey,
		queryFn: fetchMobileStatus,
		staleTime: 60_000,
		retry: false,
	});
	const keepAwake = statusQuery.data?.keepAwake;
	return (
		<>
			{keepAwake?.supported && (
				<KeepAwakeRow
					keepAwake={{ ...keepAwake, enabled: stayAwake.on, lidClosed: stayAwake.lidOn }}
					disabled={stayAwake.busy || !stayAwake.supported}
					confirming={stayAwake.busy}
					onCheckedChange={(next) => {
						if (next) stayAwake.setLid(true);
						else stayAwake.set(false, true);
					}}
				/>
			)}
			<GeneralRemoteAccessRow />
		</>
	);
}
