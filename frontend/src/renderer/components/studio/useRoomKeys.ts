// Fork addition (Crew). The 3D room from the keyboard: arrows turn and tilt it,
// + and - zoom, 0 shows all of it, and [ and ] go from person to person. Inside
// the office the arrows and W A S D are your legs, E uses what is near, and M is
// the overview.
import { type RefObject, useEffect } from "react";
import { isEditableElement, isManagedOverlayOpen } from "../../lib/shell/page-escape";
import type { StudioStage } from "./studio-stage";

export function useRoomKeys({ within, stageRef, panelRef, ids, selectedId, onSelect, onLetGo }: {
	/** Selects the page the keys belong to. */
	within: string;
	stageRef: RefObject<StudioStage | null>;
	panelRef: RefObject<HTMLElement | null>;
	/** Everyone in the room, in the order of the row. */
	ids: readonly string[];
	selectedId: string | undefined;
	onSelect: (id: string) => void;
	onLetGo: () => void;
}): void {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditableElement(event.target) || isManagedOverlayOpen()) return;
			// The same keys move through the panel's tabs and lists while focus is in there.
			if (event.target instanceof Element && event.target !== document.body && (!event.target.closest(within) || panelRef.current?.contains(event.target))) return;
			const stage = stageRef.current;
			if (stage?.walk?.key(event.code, true)) {
				event.preventDefault();
				return;
			}
			if (stage?.walk) {
				const { walk } = stage;
				const change = event.code === "KeyM" ? () => (walk.on ? walk.stop() : walk.start()) : event.code === "KeyE" && walk.on ? () => walk.use(true) : undefined;
				if (change) {
					event.preventDefault();
					if (!event.repeat) change();
					return;
				}
			}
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
		// Wherever the focus has gone since: a key left down would walk on for ever.
		const onKeyUp = (event: KeyboardEvent) => {
			const walk = stageRef.current?.walk;
			walk?.key(event.code, false);
			if (event.code === "KeyE") walk?.use(false);
		};
		const onBlur = () => stageRef.current?.walk?.rest();
		document.addEventListener("keydown", onKeyDown);
		document.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
		};
	}, [ids, onLetGo, onSelect, panelRef, selectedId, stageRef, within]);
}
