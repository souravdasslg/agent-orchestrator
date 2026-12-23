// Fork addition (Specs): the parts of a feature as stops on a line. It is the picture, the contents, and where you are.
import { useEffect, useState, type RefObject } from "react";
import type { SpecPart } from "../../lib/specs/spec-view";
import { Pressable } from "../ui/pressable";

/** More stops than this do not fit one row. */
const MANY = 5;

/** Which of the sections in `scroller` is being read. */
export function useReadingPlace(scroller: RefObject<HTMLElement | null>, key: string): number {
	const [here, setHere] = useState(0);
	useEffect(() => {
		const box = scroller.current;
		if (!box) return;
		let frame = 0;
		const read = () => {
			frame = 0;
			const line = box.getBoundingClientRect().top + Math.min(260, box.clientHeight / 3);
			const sections = [...box.querySelectorAll("[data-part]")];
			const atEnd = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
			const passed = sections.filter((s) => s.getBoundingClientRect().top < line).length - 1;
			setHere(atEnd ? sections.length - 1 : Math.max(0, passed));
		};
		const onScroll = () => {
			frame ||= requestAnimationFrame(read);
		};
		read();
		box.addEventListener("scroll", onScroll, { passive: true });
		return () => {
			box.removeEventListener("scroll", onScroll);
			cancelAnimationFrame(frame);
		};
	}, [scroller, key]);
	return here;
}

export function SpecSteps({ parts, here, onGo }: { parts: readonly SpecPart[]; here: number | null; onGo: (part: SpecPart) => void }) {
	return (
		<ol className="sp-steps" data-many={parts.length > MANY} data-testid="spec-steps">
			{parts.map((part, i) => (
				<li key={part.id} data-state={here === null ? undefined : i < here ? "past" : i === here ? "here" : undefined}>
					<Pressable aria-current={i === here ? "step" : undefined} onClick={() => onGo(part)}>
						<i aria-hidden="true" />
						<b>{part.name}</b>
						{part.caption ? <small>{part.caption}</small> : null}
					</Pressable>
				</li>
			))}
		</ol>
	);
}
