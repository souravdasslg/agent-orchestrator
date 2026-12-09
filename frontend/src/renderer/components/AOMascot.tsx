// ao-mascot.svg is generated from assets/brand/ruto.svg (see assets/brand/README.md).
import aoMascot from "../../../assets/ao-mascot.svg";
import { shellEnabled } from "../lib/shell/shell-flag"; // Fork addition (Shell)
import { BrandTile } from "./shell/BrandMark"; // Fork addition (Shell)

export function AOMascot({ className }: { className: string }) {
	if (shellEnabled()) return <BrandTile className={className} />; // Fork addition (Shell)
	return <img className={`inline-block object-contain ${className}`} src={aoMascot} alt="" aria-hidden="true" draggable={false} />;
}
