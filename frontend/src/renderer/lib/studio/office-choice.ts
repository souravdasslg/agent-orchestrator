// Fork addition (Crew). Which room the Studio opens: the office, or the simple
// room where a computer draws 3D without a graphics chip or its owner asked
// for less movement. What the user picks themselves always wins.
import { readCrewPref, writeCrewPref } from "../crew/crew-prefs";

const OFFICE = "ao.studio.office";
const WITHOUT_A_CHIP = /swiftshader|llvmpipe|softpipe|software|basic render/i;

let drawsWell: boolean | undefined;

function hasGraphicsChip(): boolean {
	const gl = document.createElement("canvas").getContext("webgl2");
	if (!gl) return false;
	const info = gl.getExtension("WEBGL_debug_renderer_info");
	const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
	gl.getExtension("WEBGL_lose_context")?.loseContext();
	return !WITHOUT_A_CHIP.test(name);
}

export function opensOffice(): boolean {
	const picked = readCrewPref(OFFICE);
	if (picked) return picked === "on";
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
	drawsWell ??= hasGraphicsChip();
	return drawsWell;
}

export function rememberOffice(on: boolean): void {
	writeCrewPref(OFFICE, on ? "on" : "off");
}
