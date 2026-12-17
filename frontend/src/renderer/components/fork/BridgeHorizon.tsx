import type { ComponentPropsWithoutRef } from "react";

export function BridgeHorizon(props: ComponentPropsWithoutRef<"div">) {
	return <div aria-hidden="true" data-bhq-horizon="" {...props} />;
}
