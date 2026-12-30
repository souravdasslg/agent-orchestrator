// Fork addition (Crew). Where you stood when you left the office: you come back
// to the same spot, or step out of the lift when you took it to another floor.
import { DESTINATIONS, type OfficePlace, YOUR_START } from "./office-plan";

let left: OfficePlace | undefined;
let inTheLift = false;

export function leaveFrom(place: OfficePlace): void {
	left = place;
}

export function takeTheLift(): void {
	inTheLift = true;
}

export function whereYouArrive(): OfficePlace {
	const place = inTheLift ? DESTINATIONS.lift : (left ?? YOUR_START);
	inTheLift = false;
	return place;
}
