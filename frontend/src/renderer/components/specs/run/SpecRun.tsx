// Fork addition (Specs): the Specs tab while agents write the specs from the code.
import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type SpecRunAgent, type SpecRunFeature, type SpecRunNote, type SpecRunState, specRunNotes, writtenCount } from "../../../lib/specs/spec-run";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import type { RunStage } from "./scene/run-stage";
import { LETTER_FLIGHT, Typewriter } from "./typewriter";
import "./spec-run.css";

export interface SpecRunWords {
	title: Record<SpecRunState["phase"], string>;
	nothing: { title: string; text: string };
	features: string;
	progress: (written: number, all: number) => string;
	files: (count: number) => string;
	skipped: (count: number) => string;
	tokens: (count: string) => string;
	cost: (amount: string) => string;
	rules: (count: number) => string;
	notWritten: string;
	from: string;
	usedIn: (features: string) => string;
	fileSkipped: string;
	reading: (agent: string, path: string) => string;
	writing: (agent: string, feature: string) => string;
	status: { waiting: string; lost: string };
	/** `time` is how long it has been, or for a limit how long it still takes. */
	notes: {
		offline: (time: string) => string;
		you: (agent: string) => string;
		limit: (agents: string, time?: string) => string;
		lost: (agent: string) => string;
		quiet: (agent: string, time: string) => string;
	};
	answer: string;
	stop: string;
	open: string;
	again: string;
	choice: {
		keep: (count: number, all: boolean) => string;
		discard: string;
		take: (feature: string) => string;
	};
}

/** Lets the user pick what to keep once the run is over. */
export interface SpecRunChoice {
	onKeep: (featureIds: string[]) => void;
	onDiscard: () => void;
	busy: boolean;
}

interface SpecRunProps {
	/** Null before a run: the project's files drift, waiting, behind `idle`. */
	run: SpecRunState | null;
	words: SpecRunWords;
	idle?: ReactNode;
	now: () => number;
	onStop?: () => void;
	onOpen?: () => void;
	choice?: SpecRunChoice;
	onAgain?: () => void;
	onAnswer?: (agentId: string) => void;
}

const clock = (ms: number) => {
	const s = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

function useTicking(on: boolean, now: () => number) {
	const [at, setAt] = useState(now);
	useEffect(() => {
		if (!on) return;
		const timer = setInterval(() => setAt(now()), 250);
		return () => clearInterval(timer);
	}, [on, now]);
	return at;
}

function Elapsed({ run, now }: { run: SpecRunState; now: () => number }) {
	const running = run.phase === "running";
	const at = useTicking(running, now);
	return <>{clock((running ? Math.max(at, run.lastAt) : run.lastAt) - run.startedAt)}</>;
}

const MOST_NOTES = 3;

function Notes({ run, words, now, onAnswer }: Pick<SpecRunProps, "words" | "now" | "onAnswer"> & { run: SpecRunState }) {
	const at = Math.max(useTicking(run.phase === "running", now), run.lastAt);
	const notes = specRunNotes(run, at);
	const limited = notes.filter((n) => n.kind === "limit");
	// Agents share one account, so their limit is one notice.
	const shown = notes.filter((n) => n.kind !== "limit" || n === limited[0]).slice(0, MOST_NOTES);
	const say = (note: SpecRunNote, timed: boolean): string => {
		switch (note.kind) {
			case "offline":
				return words.notes.offline(timed ? clock(at - note.since) : "");
			case "you":
				return words.notes.you(note.agent.name);
			case "limit":
				return words.notes.limit(new Intl.ListFormat().format(limited.map((n) => n.agent.name)), timed && note.until !== undefined && note.until > at ? clock(note.until - at) : undefined);
			case "lost":
				return words.notes.lost(note.agent.name);
			case "quiet":
				return words.notes.quiet(note.agent.name, timed ? clock(at - note.since) : "");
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
									{words.answer}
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

function Written({ feature, words }: { feature: SpecRunFeature; words: SpecRunWords }) {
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
					<h4>{words.from}</h4>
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

export function SpecRun({ run: actual, words, idle, now, onStop, onOpen, choice, onAgain, onAnswer }: SpecRunProps) {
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

	const anchorOf = useEffectEvent((id: string) => {
		const mark = marks.current.get(id)?.getBoundingClientRect();
		const box = host.current?.getBoundingClientRect();
		const view = list.current?.getBoundingClientRect();
		if (!mark || !box || !view) return undefined;
		const y = Math.min(view.bottom - 4, Math.max(view.top + 4, mark.top + mark.height / 2));
		return { x: mark.left - box.left + mark.width / 2, y: y - box.top, away: mark.bottom < view.top || mark.top > view.bottom };
	});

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
		const words_ = live.firstElementChild as HTMLElement;
		if (words_.textContent !== writer.shown) words_.textContent = writer.shown;
	};

	const onFrame = useEffectEvent((dt: number) => {
		const box = host.current?.getBoundingClientRect();
		const view = list.current?.getBoundingClientRect();
		for (const [id, element] of texts.current) {
			const writer = writers.current.get(id);
			if (!writer || !box || !view) continue;
			const letters = writer.step(dt);
			show(element, writer);
			if (!letters) continue;
			const caret = element.lastElementChild!.lastElementChild!.getBoundingClientRect();
			if (caret.top < view.top || caret.bottom > view.bottom) continue;
			const ahead = (writer.flying - letters.length) * 6.6;
			stage.current?.sendLetters(id, letters, { x: caret.left - box.left + ahead + 4, y: caret.top - box.top + caret.height / 2 }, 13, LETTER_FLIGHT);
		}
		const done = actual?.features.filter((f) => f.state === "written" && landed[f.id] !== f.text && writers.current.get(f.id)?.done) ?? [];
		if (done.length) setLanded((all) => ({ ...all, ...Object.fromEntries(done.map((f) => [f.id, f.text])) }));
	});

	const labelOf = useEffectEvent((agent: SpecRunAgent) =>
		agent.lost ? `${agent.name} · ${words.status.lost}` : agent.waiting ? `${agent.name} · ${words.status.waiting}` : agent.name,
	);
	const onPoint = useEffectEvent((file: typeof pointed) => setPointed(file));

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
					anchorOf: (id) => anchorOf(id),
					labelOf: (agent) => labelOf(agent),
					onPoint: (file) => onPoint(file),
					onFrame: (dt) => onFrame(dt),
				});
			} catch {
				return;
			}
			observer.observe(host.current);
			themes.observe(document.documentElement, { attributes: true });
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

	const paused = (feature: SpecRunFeature) => run?.offline || Boolean(run?.agents.find((a) => a.id === feature.agentId)?.waiting);
	const choosing = Boolean(choice) && run !== null && run.phase !== "running";
	const written = run?.features.filter((f) => f.state === "written") ?? [];
	const kept = written.filter((f) => !left.has(f.id));
	const uses = pointed ? run?.features.filter((f) => f.sources.includes(pointed.path)).map((f) => f.title) : undefined;

	return (
		<div ref={root} className="spr-root" data-phase={run?.phase ?? "idle"} data-drawn={drawn}>
			<div ref={host} className="spr-scene" aria-hidden="true" />
			{run ? (
				<>
					<div ref={head} className="spr-head">
						<h2 role="status">{nothing ? words.nothing.title : words.title[run.phase]}</h2>
						<p>
							{[
								words.files(run.files.length),
								run.skipped.length ? words.skipped(run.skipped.length) : null,
								run.tokens ? words.tokens(short(run.tokens)) : null,
								run.costUsd === null || !run.tokens ? null : words.cost(run.costUsd.toFixed(2)),
							]
								.filter(Boolean)
								.join(" · ")}{" "}
							· <Elapsed run={run} now={now} />
						</p>
						{run.error ? <p className="spr-error">{run.error}</p> : null}
						{nothing ? <p>{words.nothing.text}</p> : null}
						<Notes run={run} words={words} now={now} onAnswer={onAnswer} />
						<div className="spr-foot">
							{run.phase === "running" ? (
								onStop && (
									<Button type="button" variant="secondary" onClick={onStop}>
										{words.stop}
									</Button>
								)
							) : (
								<>
									{choosing && written.length > 0 ? (
										<Button type="button" variant="primary" disabled={choice!.busy || kept.length === 0} onClick={() => choice!.onKeep(kept.map((f) => f.id))}>
											{words.choice.keep(kept.length, kept.length === written.length)}
										</Button>
									) : null}
									{writtenCount(run) > 0 && onOpen ? (
										<Button type="button" variant="primary" onClick={onOpen}>
											{words.open}
										</Button>
									) : null}
									{(run.phase !== "finished" || nothing) && onAgain ? (
										<Button type="button" variant={writtenCount(run) > 0 ? "secondary" : "primary"} onClick={onAgain}>
											{words.again}
										</Button>
									) : null}
									{choosing ? (
										<Button type="button" variant="secondary" disabled={choice!.busy} onClick={choice!.onDiscard}>
											{words.choice.discard}
										</Button>
									) : null}
								</>
							)}
						</div>
						<ul className={drawn ? "sr-only" : "spr-readers"}>
							{run.phase === "running"
								? run.agents.map((agent) => {
										const feature = agent.writing ? run.features.find((f) => f.id === agent.writing) : undefined;
										if (agent.waiting || agent.lost || (!feature && !agent.reading)) return null;
										return <li key={agent.id}>{feature ? words.writing(agent.name, feature.title) : words.reading(agent.name, agent.reading!.path)}</li>;
									})
								: null}
						</ul>
					</div>
					{pointed ? (
						<div className="spr-point" style={{ left: pointed.at.x, top: pointed.at.y }}>
							<code>{pointed.path}</code>
							{run.skipped.includes(pointed.path) ? <p>{words.fileSkipped}</p> : uses?.length ? <p>{words.usedIn(new Intl.ListFormat().format(uses))}</p> : null}
						</div>
					) : null}
					<div ref={side} className="spr-side" hidden={nothing}>
						<div className="spr-side-head">
							<h3>{words.features}</h3>
							<span>{words.progress(writtenCount(run), run.features.length)}</span>
						</div>
						<ol ref={list} className="spr-list">
							{run.features.map((feature) => (
								<li key={feature.id} data-state={feature.state} data-left={choosing && left.has(feature.id)} data-paused={feature.state === "writing" && paused(feature)}>
									<span
										className="spr-mark"
										ref={(element) => {
											if (element) marks.current.set(feature.id, element);
											else marks.current.delete(feature.id);
										}}
									>
										<svg viewBox="0 0 16 16" aria-hidden="true">
											<circle cx="8" cy="8" r="5" />
											<path d={feature.state === "failed" ? "M4 12 12 4" : "M3.5 8.4 6.6 11.4 12.5 4.8"} pathLength="1" />
										</svg>
									</span>
									{choosing && feature.state === "written" ? (
										<Checkbox
											className="spr-take"
											aria-label={words.choice.take(feature.title)}
											checked={!left.has(feature.id)}
											onCheckedChange={(on) =>
												setLeft((prev) => {
													const next = new Set(prev);
													if (on) next.delete(feature.id);
													else next.add(feature.id);
													return next;
												})
											}
										/>
									) : null}
									{feature.text || feature.sources.length ? (
										<button type="button" className="spr-row" aria-expanded={open === feature.id} onClick={() => setOpen(open === feature.id ? null : feature.id)}>
											<span className="spr-name">{feature.title}</span>
											{feature.state === "written" ? <span className="spr-rules">{words.rules(feature.rules)}</span> : null}
											{feature.state === "failed" ? <span className="spr-rules">{words.notWritten}</span> : null}
										</button>
									) : (
										<div className="spr-row">
											<span className="spr-name">{feature.title}</span>
											{feature.state === "failed" ? <span className="spr-rules">{words.notWritten}</span> : null}
										</div>
									)}
									{feature.state === "writing" ? (
										<div
											className="spr-text"
											ref={(element) => {
												if (element) texts.current.set(feature.id, element);
												else texts.current.delete(feature.id);
											}}
										>
											<div />
											<p>
												<span />
												<i aria-hidden="true" />
											</p>
										</div>
									) : null}
									{open === feature.id ? <Written feature={feature} words={words} /> : null}
								</li>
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
