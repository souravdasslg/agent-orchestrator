// Fork addition (Crew). The 3D room from the keyboard: arrows turn and tilt it,
// + and - zoom, 0 shows all of it, and [ and ] go from person to person.
import { type RefObject, useEffect } from "react";
import { isEditableElement, isManagedOverlayOpen } from "../../lib/shell/page-escape";
import type { RoomStage } from "./room3d/stage";

export function useRoomKeys({ within, stageRef, panelRef, ids, selectedId, onSelect, onLetGo, enabled = true }: {
	/** Selects the page the keys belong to. */
	within: string;
	stageRef: RefObject<RoomStage | null>;
	panelRef: RefObject<HTMLElement | null>;
	/** Everyone in the room, in the order of the row. */
	ids: readonly string[];
	selectedId: string | undefined;
	onSelect: (id: string) => void;
	onLetGo: () => void;
	enabled?: boolean;
}): void {
	useEffect(() => {
		if (!enabled) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditableElement(event.target) || isManagedOverlayOpen()) return;
			// The same keys move through the panel's tabs and lists while focus is in there.
			if (event.target instanceof Element && event.target !== document.body && (!event.target.closest(within) || panelRef.current?.contains(event.target))) return;
			const stage = stageRef.current;
			const step = (by: number) => {
				if (ids.length === 0) return;
				const from = selectedId ? ids.indexOf(selectedId) : -1;
				onSelect(ids[(from + by + ids.length) % ids.length]);
			};
			const keys: Record<string, () => void> = {
				ArrowLeft: () => stage?.turn(-0.4),
				ArrowRight: () => stage?.turn(0.4),
				ArrowUp: () => stage?.tilt(-0.18),
				ArrowDown: () => stage?.tilt(0.18),
				"+": () => stage?.zoom(0.78),
				"=": () => stage?.zoom(0.78),
				"-": () => stage?.zoom(1.28),
				"0": onLetGo,
				"[": () => step(selectedId ? -1 : 0),
				"]": () => step(1),
			};
			if (!Object.hasOwn(keys, event.key)) return;
			event.preventDefault();
			keys[event.key]();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [enabled, ids, onLetGo, onSelect, panelRef, selectedId, stageRef, within]);
}
