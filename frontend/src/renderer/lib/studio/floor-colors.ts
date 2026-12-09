// Fork addition (Crew). The floor boards' type and colours, shared by the
// drawing (floor-draw.ts) and the HTML over it (studio.css reads them as the
// --studio-floor-* variables the Studio's root sets from FLOOR_CSS_VARS).

import type { CSSProperties } from "react";
import art from "./floor-art.json";

/** The boards' type: their text takes the system font. */
export const BOARD_FONT = '-apple-system, BlinkMacSystemFont, "Geist", "Helvetica Neue", sans-serif';

export const INK = "oklch(0.24 0.02 280)";
export const FG = "#f6f5f4";
export const MUTED = "#a9a8a5";
export const BLUE = "#60a5fa";
export const AMBER = "#f59e0b";
export const GREEN = "#4ade80";
export const PAPER = "#f2eee4";
export const PAPER_INK = "#2b2a33";

/** The type and colours as the CSS variables studio.css reads, set on the Studio's root. */
export const FLOOR_CSS_VARS = {
	"--studio-floor-font": BOARD_FONT,
	"--studio-floor-fg": FG,
	"--studio-floor-muted": MUTED,
	"--studio-floor-paper": PAPER,
	"--studio-floor-paper-ink": PAPER_INK,
	"--studio-floor-blue": BLUE,
	"--studio-floor-bubble-size": `${art.bubbles.type.px}px`,
	"--studio-floor-bubble-weight": art.bubbles.type.weight,
} as CSSProperties;
