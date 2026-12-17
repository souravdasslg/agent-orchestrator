// Fork addition (Shell). OS dock badge runtime backed by the unified Needs you count.

import { useEffect } from "react";
import { aoBridge } from "../../lib/bridge";
import { useNeedsYou } from "../../lib/shell/use-needs-you";

export function ShellDockBadgeRuntime() {
	const { count } = useNeedsYou();

	useEffect(() => {
		void aoBridge.notifications.setBadge(count);
	}, [count]);

	return null;
}
