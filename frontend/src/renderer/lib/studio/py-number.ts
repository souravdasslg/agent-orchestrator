// Fork addition (Crew). Numbers as the boards' generator (Python) prints and
// rounds them, so the floor's drawing and places land on the boards' exact
// pixels.

/**
 * f"{value:.{digits}f}": the value's exact binary value rounded to digits
 * decimals. toFixed rounds the same way except at an exact tie, which it
 * rounds away from zero and Python to the even digit. A tie at d decimals is
 * a value whose double times 2^(d+1) is an odd integer.
 */
export function fixed(value: number, digits: number): string {
	const size = Math.abs(value);
	const sign = value < 0 || Object.is(value, -0) ? "-" : "";
	const halves = size * 2 ** (digits + 1);
	if (!Number.isInteger(halves) || halves % 2 === 0) return sign + size.toFixed(digits);
	const below = Math.floor(size * 10 ** digits);
	const units = String(below % 2 === 0 ? below : below + 1).padStart(digits + 1, "0");
	return sign + (digits ? `${units.slice(0, -digits)}.${units.slice(-digits)}` : units);
}

/** round(value, digits): the double nearest the value printed to digits decimals. */
export function pyRound(value: number, digits: number): number {
	return Number(fixed(value, digits));
}

/** A Python float as a bare {value} prints it: a whole number keeps its ".0". */
export function pyFloat(value: number): string {
	if (Object.is(value, -0)) return "-0.0";
	return Number.isInteger(value) ? `${value}.0` : String(value);
}
