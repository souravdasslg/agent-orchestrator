// Fork addition (Crew). Keeps the Studio's 3D room on screen: the office, whose
// code and files are only read once it is wanted, or the simple room.
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { RoomStage } from "./room3d/stage";
import type { RoomView, StageEvents, StudioStage } from "./studio-stage";

export function useStudioStage({ hostRef, stageRef, office, view, events, onNoOffice }: {
	hostRef: RefObject<HTMLDivElement | null>;
	stageRef: RefObject<StudioStage | null>;
	office: boolean;
	view: RoomView;
	events: StageEvents;
	/** The office did not open, so the simple room should. */
	onNoOffice: () => void;
}): { noRoom: boolean; loading?: number } {
	const [noRoom, setNoRoom] = useState(false);
	const [loading, setLoading] = useState<number>();
	const latest = useRef({ view, events, onNoOffice });

	useLayoutEffect(() => {
		latest.current = { view, events, onNoOffice };
	}, [events, onNoOffice, view]);

	useLayoutEffect(() => {
		const host = hostRef.current;
		if (!host) return;
		let stage: StudioStage | undefined;
		let gone = false;
		const giveUp = () => {
			if (!gone) latest.current.onNoOffice();
		};
		const open = (Stage: new (host: HTMLElement, events: StageEvents) => StudioStage) => {
			stage = new Stage(host, {
				onPick: (pick) => latest.current.events.onPick(pick),
				onHover: (pick, at) => latest.current.events.onHover(pick, at),
				onMoved: () => latest.current.events.onMoved(),
				onDrawn: (drawn) => latest.current.events.onDrawn(drawn),
				onLoading: (share) => setLoading(share < 1 ? share : undefined),
				onFailed: giveUp,
				onWalking: (walking) => latest.current.events.onWalking?.(walking),
				onSmallTalk: (who, line) => latest.current.events.onSmallTalk?.(who, line),
				onNear: (near) => latest.current.events.onNear?.(near),
				onUse: (used) => latest.current.events.onUse?.(used),
				onGame: (news) => latest.current.events.onGame?.(news),
			});
			stageRef.current = stage;
			stage.show(latest.current.view);
		};
		if (office) {
			setLoading(0);
			import("./office/stage").then(({ OfficeStage }) => {
				if (!gone) open(OfficeStage);
			}).catch(giveUp);
		} else {
			try {
				open(RoomStage);
			} catch {
				// No WebGL here: the page works without its picture.
				setNoRoom(true);
			}
		}
		return () => {
			gone = true;
			setLoading(undefined);
			stageRef.current = null;
			stage?.dispose();
		};
	}, [hostRef, office, stageRef]);

	useLayoutEffect(() => {
		stageRef.current?.show(view);
	}, [stageRef, view]);

	return { noRoom, ...(loading === undefined ? {} : { loading }) };
}
