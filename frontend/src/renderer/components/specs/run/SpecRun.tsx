// Fork addition (Specs): the Specs tab while agents write the specs from the code.
import { type Dispatch, memo, type ReactNode, type RefObject, type SetStateAction, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useClockNowMs } from "../../../lib/format-time";
import { featurePaused, isWorking, type SpecRunAgent, type SpecRunFeature, type SpecRunNote, type SpecRunState, specRunNotes } from "../../../lib/specs/spec-run";
import type { SpecRunInfo } from "../../../lib/specs/specs-types";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import type { RunStage } from "./scene/run-stage";
import { LETTER_FLIGHT, Typewriter } from "./typewriter";
import "./spec-run.css";

/** Lets the user pick what to keep once the run is over. */
interface SpecRunChoice {
	onKeep: (featureIds: string[]) => void;
	onDiscard: () => void;
	busy: boolean;
}

interface SpecRunProps {
	/** Null before a run: the project's files drift, waiting, behind `idle`. */
	run: SpecRunState | null;
	kind?: SpecRunInfo["kind"];
	/** Another go continues this run instead of starting over. */
	goesOn: boolean;
	idle: ReactNode;
	onStop: () => void;
	choice: SpecRunChoice;
	onAgain: () => void;
	onAnswer?: (agentId: string) => void;
}

const clock = (ms: number) => {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Stands still once the run has ended. */
function useRunClock(run: SpecRunState) {
	const running = run.phase === "running";
	const now = useClockNowMs(running, 250);
	return running ? Math.max(now, run.lastAt) : run.lastAt;
}

function Elapsed({ run }: { run: SpecRunState }) {
	return <>{clock(useRunClock(run) - run.startedAt)}</>;
}

const MOST_NOTES = 3;

function Notes({ run, onAnswer }: Pick<SpecRunProps, "onAnswer"> & { run: SpecRunState }) {
	const { t } = useTranslation();
	const at = useRunClock(run);
	const shown = specRunNotes(run, at).slice(0, MOST_NOTES);
	const say = (note: SpecRunNote, timed: boolean): string => {
		switch (note.kind) {
			case "offline":
				return timed ? t("specs.run.note.offlineFor", { time: clock(at - note.since) }) : t("specs.run.note.offline");
			case "you":
				return t("specs.run.note.you", { agent: note.agent.name });
			case "limit": {
				const agents = new Intl.ListFormat().format(note.agents.map((a) => a.name));
				return timed && note.until !== undefined && note.until > at ? t("specs.run.note.limitFor", { agents, time: clock(note.until - at) }) : t("specs.run.note.limit", { agents });
			}
			case "lost":
				return t("specs.run.note.lost", { agent: note.agent.name });
			case "quiet":
				return timed ? t("specs.run.note.quietFor", { agent: note.agent.name, time: clock(at - note.since) }) : t("specs.run.note.quiet", { agent: note.agent.name });
		}
	};
	return (
		<>
			{shown.length ? (
				<ul className="spr-notes">
					{shown.map((note) => (
						<li key={note.kind === "offline" ? "offline" : `${note.kind}-${note.agent.id}`} data-kind={note.kind}>
							<span>{say(note, true)}</span>
							{note.kind === "you" && onAnswer ? (
								<Button type="button" variant="primary" onClick={() => onAnswer(note.agent.id)}>
									{t("specs.run.answer")}
								</Button>
							) : null}
						</li>
					))}
				</ul>
			) : null}
			{/* Spoken once when it comes up, not again with every second. */}
			<p className="sr-only" role="status">
				{shown.map((note) => say(note, false)).join(". ")}
			</p>
		</>
	);
}

function Written({ feature }: { feature: SpecRunFeature }) {
	const { t } = useTranslation();
	const [first, ...rules] = feature.text.split("\n").filter(Boolean);
	return (
		<div className="spr-text">
			{feature.state === "writing" ? null : (
				<>
					{first ? <p>{first}</p> : null}
					{rules.map((rule) => (
						<p key={rule} data-rule="true">
							{rule}
						</p>
					))}
				</>
			)}
			{feature.sources.length ? (
				<div className="spr-from">
					<h4>{t("specs.run.from")}</h4>
					{feature.sources.map((path) => (
						<code key={path} title={path}>
							{path.slice(path.lastIndexOf("/") + 1)}
						</code>
					))}
				</div>
			) : null}
		</div>
	);
}

function register(elements: Map<string, HTMLElement>, id: string, element: HTMLElement | null) {
	if (element) elements.set(id, element);
	else elements.delete(id);
}

interface FeatureRowProps {
	feature: SpecRunFeature;
	open: boolean;
	choosing: boolean;
	left: boolean;
	paused: boolean;
	marks: RefObject<Map<string, HTMLElement>>;
	texts: RefObject<Map<string, HTMLElement>>;
	setOpen: (featureId: string | null) => void;
	setLeft: Dispatch<SetStateAction<ReadonlySet<string>>>;
}

/** Text streams in several times a second for one feature; the rows of the others stay as they are. */
const FeatureRow = memo(function FeatureRow({ feature, open, choosing, left, paused, marks, texts, setOpen, setLeft }: FeatureRowProps) {
	const { t } = useTranslation();
	const { id, title, state } = feature;
	const openable = Boolean(feature.text || feature.sources.length);
	const note = state === "failed" ? t("specs.run.notWritten") : state === "written" && openable ? t("specs.count.rules", { count: feature.rules }) : null;
	const line = (
		<>
			<span className="spr-name">{title}</span>
			{note === null ? null : <span className="spr-rules">{note}</span>}
		</>
	);
	return (
		<li data-state={state} data-left={left} data-paused={paused}>
			<span className="spr-mark" ref={(element) => register(marks.current, id, element)}>
				<svg viewBox="0 0 16 16" aria-hidden="true">
					<circle cx="8" cy="8" r="5" />
					<path d={state === "failed" ? "M4 12 12 4" : "M3.5 8.4 6.6 11.4 12.5 4.8"} pathLength="1" />
				</svg>
			</span>
			{choosing && state === "written" ? (
				<Checkbox
					className="spr-take"
					aria-label={t("specs.run.take", { feature: title })}
					checked={!left}
					onCheckedChange={(on) =>
						setLeft((prev) => {
							const next = new Set(prev);
							if (on) next.delete(id);
							else next.add(id);
							return next;
						})
					}
				/>
			) : null}
			{openable ? (
				<button type="button" className="spr-row" aria-expanded={open} onClick={() => setOpen(open ? null : id)}>
					{line}
				</button>
			) : (
				<div className="spr-row">{line}</div>
			)}
			{state === "writing" ? (
				<div className="spr-text" ref={(element) => register(texts.current, id, element)}>
					<div />
					<p>
						<span />
						<i aria-hidden="true" />
					</p>
				</div>
			) : null}
			{open ? <Written feature={feature} /> : null}
		</li>
	);
});

function usePrefersStill() {
	const query = "(prefers-reduced-motion: reduce)";
	const [still, setStill] = useState(() => window.matchMedia(query).matches);
	useEffect(() => {
		const media = window.matchMedia(query);
		const read = () => setStill(media.matches);
		media.addEventListener("change", read);
		return () => media.removeEventListener("change", read);
	}, []);
	return still;
}

export function SpecRun({ run: actual, kind, goesOn, idle, onStop, choice, onAgain, onAnswer }: SpecRunProps) {
	const { t } = useTranslation();
	const root = useRef<HTMLDivElement>(null);
	const host = useRef<HTMLDivElement>(null);
	const list = useRef<HTMLOListElement>(null);
	const side = useRef<HTMLDivElement>(null);
	const head = useRef<HTMLDivElement>(null);
	const stage = useRef<RunStage | null>(null);
	const marks = useRef(new Map<string, HTMLElement>());
	const texts = useRef(new Map<string, HTMLElement>());
	const writers = useRef(new Map<string, Typewriter>());
	const still = usePrefersStill();
	const [drawn, setDrawn] = useState(false);
	const [open, setOpen] = useState<string | null>(null);
	const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
	const [pointed, setPointed] = useState<{ path: string; at: { x: number; y: number } } | null>(null);
	const [landed, setLanded] = useState<Readonly<Record<string, string>>>({});

	// A feature counts as written once its last letter has landed, and the run as finished once all have.
	const run = useMemo(() => {
		if (!actual || !drawn) return actual;
		const flying = (f: SpecRunFeature) => f.state === "written" && landed[f.id] !== f.text;
		if (!actual.features.some(flying)) return actual;
		return {
			...actual,
			phase: actual.phase === "finished" ? ("running" as const) : actual.phase,
			features: actual.features.map((f) => (flying(f) ? { ...f, state: "writing" as const } : f)),
		};
	}, [actual, drawn, landed]);

	const anchors = () => {
		const box = host.current?.getBoundingClientRect();
		const view = list.current?.getBoundingClientRect();
		return (id: string) => {
			const mark = marks.current.get(id)?.getBoundingClientRect();
			if (!mark || !box || !view) return undefined;
			const y = Math.min(view.bottom - 4, Math.max(view.top + 4, mark.top + mark.height / 2));
			return { x: mark.left - box.left + mark.width / 2, y: y - box.top, away: mark.bottom < view.top || mark.top > view.bottom };
		};
	};

	const show = (element: HTMLElement, writer: Typewriter) => {
		const [past, live] = element.children as unknown as [HTMLElement, HTMLElement];
		const lines = writer.past;
		if (past.childElementCount !== lines.length) {
			past.replaceChildren(
				...lines.map((line, i) => {
					const p = document.createElement("p");
					p.textContent = line;
					if (i > 0) p.dataset.rule = "true";
					return p;
				}),
			);
			live.dataset.rule = String(lines.length > 0);
		}
		const words = live.firstElementChild as HTMLElement;
		if (words.textContent !== writer.shown) words.textContent = writer.shown;
	};

	const onFrame = useEffectEvent((dt: number) => {
		const box = host.current?.getBoundingClientRect();
		const view = list.current?.getBoundingClientRect();
		if (!box || !view) return;
		const sent: Array<{ id: string; element: HTMLElement; letters: string; flying: number }> = [];
		for (const { id } of actual?.features ?? []) {
			const element = texts.current.get(id);
			const writer = writers.current.get(id);
			if (!element || !writer) continue;
			const letters = writer.step(dt);
			show(element, writer);
			if (letters) sent.push({ id, element, letters, flying: writer.flying });
		}
		// Measured after all the text is in, so that the page is laid out once.
		for (const { id, element, letters, flying } of sent) {
			const caret = element.lastElementChild!.lastElementChild!.getBoundingClientRect();
			if (caret.top < view.top || caret.bottom > view.bottom) continue;
			const ahead = (flying - letters.length) * 6.6;
			stage.current?.sendLetters(id, letters, { x: caret.left - box.left + ahead + 4, y: caret.top - box.top + caret.height / 2 }, 13, LETTER_FLIGHT);
		}
		const done = actual?.features.filter((f) => f.state === "written" && landed[f.id] !== f.text && writers.current.get(f.id)?.done) ?? [];
		if (done.length) setLanded((all) => ({ ...all, ...Object.fromEntries(done.map((f) => [f.id, f.text])) }));
	});

	const labelOf = useEffectEvent((agent: SpecRunAgent) =>
		agent.lost ? `${agent.name} · ${t("specs.run.status.lost")}` : agent.waiting ? `${agent.name} · ${t("specs.run.status.waiting")}` : agent.name,
	);

	const measure = useEffectEvent(() => {
		const box = host.current?.getBoundingClientRect();
		const list_ = side.current?.getBoundingClientRect();
		const beside = list_?.width ? list_ : undefined;
		const top = head.current?.getBoundingClientRect();
		if (!box || !stage.current || box.width < 2 || box.height < 2) return;
		const stacked = Boolean(beside && beside.left - box.left < box.width * 0.3);
		stage.current.setLayout({
			width: box.width,
			height: box.height,
			stacked,
			area: {
				left: 0,
				top: top && run ? top.bottom - box.top : 0,
				right: beside && !stacked ? beside.left - box.left : box.width,
				bottom: beside && stacked ? beside.top - box.top : box.height,
			},
		});
	});

	const syncStage = useEffectEvent(() => stage.current?.sync(run));

	// The scene and three.js load on their own, so the words are there at once and stay if WebGL is missing.
	useEffect(() => {
		if (still) return;
		let gone = false;
		const observer = new ResizeObserver(() => measure());
		const themes = new MutationObserver(() => stage.current?.setTheme());
		void import("./scene/run-stage").then(({ RunStage: Stage }) => {
			if (gone || !host.current || !root.current) return;
			try {
				stage.current = new Stage(host.current, root.current, {
					anchors,
					labelOf: (agent) => labelOf(agent),
					onPoint: setPointed,
					onFrame: (dt) => onFrame(dt),
				});
			} catch {
				return;
			}
			observer.observe(host.current);
			themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-style-theme", "data-bhq"] });
			setDrawn(true);
			measure();
			syncStage();
		});
		return () => {
			gone = true;
			observer.disconnect();
			themes.disconnect();
			stage.current?.dispose();
			stage.current = null;
			setDrawn(false);
		};
	}, [still]);

	useLayoutEffect(() => {
		for (const feature of actual?.features ?? []) {
			let writer = writers.current.get(feature.id);
			if (!writer) writers.current.set(feature.id, (writer = new Typewriter()));
			writer.setText(feature.text);
			if (feature.state === "written") writer.hurry();
			const element = texts.current.get(feature.id);
			if (!drawn) writer.settle();
			if (!drawn && element) show(element, writer);
		}
		// What was there before the picture is taken as read.
		if (!drawn) setLanded(Object.fromEntries((actual?.features ?? []).map((f) => [f.id, f.text])));
	}, [actual, drawn]);

	useLayoutEffect(() => stage.current?.sync(run), [run, drawn]);
	useEffect(() => stage.current?.focus(open), [open, drawn]);

	const started = run !== null;
	const nothing = run?.phase === "finished" && run.features.length === 0;
	useLayoutEffect(() => {
		measure();
		if (!started || !head.current) return;
		const observer = new ResizeObserver(() => measure());
		observer.observe(head.current);
		return () => observer.disconnect();
	}, [started, nothing]);

	const writing = run?.features.findLast((f) => f.state === "writing")?.id;
	useEffect(() => {
		if (writing && open === null) marks.current.get(writing)?.closest("li")?.scrollIntoView({ block: "nearest" });
	}, [writing, open]);

	const choosing = run !== null && run.phase !== "running";
	const written = run?.features.filter((f) => f.state === "written") ?? [];
	const kept = written.filter((f) => !left.has(f.id));
	const readable = kind === "readable";
	const title = {
		running: t(readable ? "specs.run.title.readable" : "specs.run.title.running"),
		finished: t(readable ? "specs.run.title.readableDone" : "specs.run.title.finished"),
		stopped: t("specs.run.title.stopped"),
		failed: t("specs.run.title.failed"),
	};
	const uses = pointed ? run?.features.filter((f) => f.sources.includes(pointed.path)).map((f) => f.title) : undefined;

	return (
		<div ref={root} className="spr-root" data-phase={run?.phase ?? "idle"}>
			<div ref={host} className="spr-scene" aria-hidden="true" />
			{run ? (
				<>
					<div ref={head} className="spr-head">
						<h2 role="status">{nothing ? t("specs.run.nothing.title") : title[run.phase]}</h2>
						<p>
							{[
								t("specs.run.files", { count: run.files.length }),
								run.skipped.length ? t("specs.run.skipped", { count: run.skipped.length }) : null,
								run.tokens ? t("specs.run.tokens", { amount: short(run.tokens) }) : null,
								run.costUsd === null || !run.tokens ? null : t("specs.run.cost", { amount: run.costUsd.toFixed(2) }),
							]
								.filter(Boolean)
								.join(" · ")}{" "}
							· <Elapsed run={run} />
						</p>
						{run.error ? <p className="spr-error">{run.error}</p> : null}
						{nothing ? <p>{t("specs.run.nothing.text")}</p> : null}
						<Notes run={run} onAnswer={onAnswer} />
						<div className="spr-foot">
							{run.phase === "running" ? (
								<Button type="button" variant="secondary" onClick={onStop}>
									{t("specs.run.stop")}
								</Button>
							) : (
								<>
									{written.length > 0 ? (
										<Button type="button" variant="primary" disabled={choice.busy || kept.length === 0} onClick={() => choice.onKeep(kept.map((f) => f.id))}>
											{t(kept.length === written.length ? "specs.run.keepAll" : "specs.run.keep", { count: kept.length })}
										</Button>
									) : null}
									{run.phase !== "finished" || nothing ? (
										<Button type="button" variant={written.length > 0 ? "secondary" : "primary"} onClick={onAgain}>
											{t(goesOn ? "specs.run.goOn" : "specs.run.again")}
										</Button>
									) : null}
									<Button type="button" variant="secondary" disabled={choice.busy} onClick={choice.onDiscard}>
										{t("specs.run.discard")}
									</Button>
								</>
							)}
						</div>
						<ul className={drawn ? "sr-only" : "spr-readers"}>
							{run.phase === "running"
								? run.agents.map((agent) => {
										const feature = agent.writing ? run.features.find((f) => f.id === agent.writing) : undefined;
										if (!isWorking(agent) || (!feature && !agent.reading)) return null;
										return <li key={agent.id}>{feature ? t("specs.run.writing", { agent: agent.name, feature: feature.title }) : t("specs.run.reading", { agent: agent.name, path: agent.reading!.path })}</li>;
									})
								: null}
						</ul>
					</div>
					{pointed ? (
						<div className="spr-point" style={{ left: pointed.at.x, top: pointed.at.y }}>
							<code>{pointed.path}</code>
							{run.skipped.includes(pointed.path) ? <p>{t("specs.run.fileSkipped")}</p> : uses?.length ? <p>{t("specs.run.usedIn", { features: new Intl.ListFormat().format(uses) })}</p> : null}
						</div>
					) : null}
					<div ref={side} className="spr-side" hidden={nothing}>
						<div className="spr-side-head">
							<h3>{t("specs.run.features")}</h3>
							<span>{t("specs.run.progress", { written: written.length, all: run.features.length })}</span>
						</div>
						<ol ref={list} className="spr-list">
							{run.features.map((feature) => (
								<FeatureRow
									key={feature.id}
									feature={feature}
									open={open === feature.id}
									choosing={choosing}
									left={choosing && left.has(feature.id)}
									paused={feature.state === "writing" && featurePaused(run, feature)}
									marks={marks}
									texts={texts}
									setOpen={setOpen}
									setLeft={setLeft}
								/>
							))}
						</ol>
					</div>
				</>
			) : (
				<div className="spr-idle">{idle}</div>
			)}
		</div>
	);
}
