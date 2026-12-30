// Fork addition (Crew). What you set in the office: its time of day, and
// whether it makes sound, which is remembered.
import { useCallback, useMemo, useState } from "react";
import { readCrewPref, writeCrewPref } from "../../lib/crew/crew-prefs";
import type { OfficeTime } from "./OfficeControls";

const SOUND = "ao.studio.sound";

export interface OfficeSettings {
	time: OfficeTime;
	sound: boolean;
	setTime: (time: OfficeTime) => void;
	setSound: (on: boolean) => void;
}

export function useOfficeSettings(): OfficeSettings {
	const [time, setTime] = useState<OfficeTime>("clock");
	const [sound, hear] = useState(() => readCrewPref(SOUND) !== "off");
	const setSound = useCallback((on: boolean) => {
		writeCrewPref(SOUND, on ? "on" : "off");
		hear(on);
	}, []);
	return useMemo(() => ({ time, sound, setTime, setSound }), [setSound, sound, time]);
}
