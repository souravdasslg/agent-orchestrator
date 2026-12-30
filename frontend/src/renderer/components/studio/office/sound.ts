// Fork addition (Crew). What the office sounds like. Every sound is made here
// from noise and tones, so there are no recordings: the room, the wind and the
// fire outside, your steps, the DJ's music and the small noises of things.

type Wave = OscillatorType;

interface Loop {
	gain: GainNode;
	filter: BiquadFilterNode;
}

interface Song {
	beats: number;
	bass: readonly number[];
	chord: readonly number[];
	wave: Wave;
}

const LOUDNESS = 0.55;
const AHEAD = 0.12;
const SONGS: readonly Song[] = [
	{ beats: 112, bass: [45, 45, 41, 43], chord: [0, 3, 7, 10], wave: "triangle" },
	{ beats: 88, bass: [38, 36, 41, 33], chord: [0, 4, 7, 11], wave: "sine" },
	{ beats: 124, bass: [40, 40, 43, 38], chord: [0, 3, 7, 12], wave: "sawtooth" },
	{ beats: 102, bass: [36, 41, 43, 41], chord: [0, 4, 7, 9], wave: "square" },
];
const TUNE = [0, 7, 12, 10, 7, 3, 5, 7];
const pitch = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** Where the ears are. */
export interface Hearing {
	outdoors: boolean;
	toFire: number;
	toMusic: number;
}

interface Tone {
	to?: number;
	after?: number;
	out?: AudioNode;
}

export class OfficeSound {
	/** Whether the DJ is playing. */
	music = false;
	private context: AudioContext | undefined;
	private master!: GainNode;
	private noise!: AudioBuffer;
	private room!: Loop;
	private wind!: Loop;
	private fire!: Loop;
	private band!: { gain: GainNode; filter: BiquadFilterNode };
	private on = true;
	private away = false;
	private song = 0;
	private step = 0;
	private nextNote = 0;

	/** A browser only lets a page make sound once someone has pressed something. */
	start(): void {
		if (!this.on || this.context) return;
		if (!("AudioContext" in window)) return;
		const context = new AudioContext();
		this.context = context;
		this.master = context.createGain();
		this.master.gain.value = 0;
		const even = context.createDynamicsCompressor();
		this.master.connect(even).connect(context.destination);
		this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
		const grains = this.noise.getChannelData(0);
		for (let at = 0; at < grains.length; at += 1) grains[at] = Math.random() * 2 - 1;
		this.room = this.loop("lowpass", 170, 0.4);
		this.wind = this.loop("bandpass", 420, 0.6);
		this.fire = this.loop("highpass", 1700, 0.5);
		const gain = context.createGain();
		gain.gain.value = 0;
		const filter = context.createBiquadFilter();
		filter.type = "lowpass";
		gain.connect(filter).connect(this.master);
		this.band = { gain, filter };
		this.level();
	}

	private loop(type: BiquadFilterType, frequency: number, sharpness: number): Loop {
		const context = this.context as AudioContext;
		const source = context.createBufferSource();
		source.buffer = this.noise;
		source.loop = true;
		const filter = context.createBiquadFilter();
		filter.type = type;
		filter.frequency.value = frequency;
		filter.Q.value = sharpness;
		const gain = context.createGain();
		gain.gain.value = 0;
		source.connect(filter).connect(gain).connect(this.master);
		source.start(0, Math.random());
		return { gain, filter };
	}

	/** Sound as a whole, as chosen in the office's options. */
	set enabled(on: boolean) {
		this.on = on;
		this.level();
	}

	/** Silent while you are in another window. */
	set elsewhere(on: boolean) {
		this.away = on;
		this.level();
	}

	private level(): void {
		if (!this.context) return;
		const silent = !this.on || this.away;
		this.master.gain.setTargetAtTime(silent ? 0 : LOUDNESS, this.context.currentTime, 0.08);
		if (silent) void this.context.suspend();
		else void this.context.resume();
	}

	nextSong(): void {
		if (this.music) this.song += 1;
		this.music = true;
	}

	private tone(frequency: number, seconds: number, wave: Wave, loudness: number, { to, after = 0, out = this.master }: Tone = {}): void {
		const { context } = this;
		if (!context || context.state !== "running") return;
		const at = context.currentTime + after;
		const voice = context.createOscillator();
		const gain = context.createGain();
		voice.type = wave;
		voice.frequency.setValueAtTime(frequency, at);
		if (to) voice.frequency.exponentialRampToValueAtTime(to, at + seconds);
		gain.gain.setValueAtTime(0, at);
		gain.gain.linearRampToValueAtTime(loudness, at + 0.006);
		gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
		voice.connect(gain).connect(out);
		voice.start(at);
		voice.stop(at + seconds + 0.02);
	}

	private hiss(seconds: number, frequency: number, loudness: number, type: BiquadFilterType = "bandpass", { after = 0, out = this.master }: Tone = {}): void {
		const { context } = this;
		if (!context || context.state !== "running") return;
		const at = context.currentTime + after;
		const source = context.createBufferSource();
		source.buffer = this.noise;
		const filter = context.createBiquadFilter();
		filter.type = type;
		filter.frequency.value = frequency;
		const gain = context.createGain();
		gain.gain.setValueAtTime(loudness, at);
		gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
		source.connect(filter).connect(gain).connect(out);
		source.start(at, Math.random() * 1.5);
		source.stop(at + seconds + 0.02);
	}

	private notes(notes: readonly number[], seconds: number, loudness: number, apart: number): void {
		for (const [index, frequency] of notes.entries()) this.tone(frequency, seconds, "triangle", loudness, { after: index * apart });
	}

	footstep(running: boolean, onWood: boolean): void {
		const firm = running ? 1.2 : 0.8;
		this.hiss(0.055, onWood ? 900 : 520, 0.055 * firm);
		this.tone(onWood ? 120 : 80, 0.05, "sine", 0.05 * firm, { to: 60 });
	}

	click(): void {
		this.tone(620, 0.07, "sine", 0.05, { to: 820 });
	}

	good(): void {
		this.notes([523, 659, 784], 0.2, 0.07, 0.07);
	}

	question(): void {
		this.notes([740, 988], 0.2, 0.07, 0.13);
	}

	finished(): void {
		this.notes([523, 659, 784, 1047, 784, 1047, 1319], 0.34, 0.09, 0.11);
	}

	bad(): void {
		this.tone(220, 0.25, "sawtooth", 0.04, { to: 140 });
	}

	lift(): void {
		this.tone(880, 0.7, "sine", 0.08);
		this.tone(660, 0.9, "sine", 0.08, { after: 0.28 });
	}

	meow(): void {
		this.tone(560, 0.2, "sawtooth", 0.03, { to: 840 });
		this.tone(820, 0.36, "sawtooth", 0.03, { to: 470, after: 0.18 });
	}

	purr(): void {
		for (let beat = 0; beat < 28; beat += 1) this.tone(58, 0.05, "triangle", 0.07, { to: 48, after: beat * 0.075 });
	}

	bounce(hard: number): void {
		this.tone(150, 0.09, "sine", 0.2 * hard, { to: 70 });
		this.hiss(0.03, 900, 0.05 * hard);
	}

	rim(): void {
		this.tone(410, 0.3, "triangle", 0.09, { to: 390 });
		this.tone(1130, 0.2, "sine", 0.04);
	}

	swish(): void {
		this.hiss(0.28, 3200, 0.09);
	}

	coffee(): void {
		this.hiss(1.5, 2600, 0.05);
		this.tone(95, 1.4, "triangle", 0.05);
	}

	zap(): void {
		this.tone(900, 0.09, "square", 0.03, { to: 240 });
	}

	pop(): void {
		this.tone(300, 0.12, "square", 0.03, { to: 90 });
	}

	/** Follows your ears: loud next to the DJ, a dull thump from the other side of the floor. */
	update({ outdoors, toFire, toMusic }: Hearing, party: boolean): void {
		const { context, band } = this;
		if (!context || context.state !== "running") return;
		const now = context.currentTime;
		const set = (value: AudioParam, goal: number, soon = 0.25) => value.setTargetAtTime(goal, now, soon);
		set(this.room.gain.gain, outdoors ? 0.012 : 0.035);
		set(this.wind.gain.gain, outdoors ? 0.035 + 0.012 * Math.sin(now * 0.7) : 0.003);
		set(this.wind.filter.frequency, 380 + 120 * Math.sin(now * 0.4));
		set(this.fire.gain.gain, Math.max(0, 1 - toFire / 6) * 0.03 * (0.6 + Math.random() * 0.8), 0.04);
		const near = 1 / (1 + (toMusic / 5.5) ** 2);
		const plays = this.music || party;
		set(band.gain.gain, plays ? 0.06 + 0.5 * near : 0, 0.35);
		set(band.filter.frequency, 300 + 15000 * near * near * (outdoors ? 0.25 : 1), 0.3);
		if (plays) this.playOn(now);
		else this.nextNote = 0;
	}

	private playOn(now: number): void {
		const { beats, bass, chord, wave } = SONGS[this.song % SONGS.length];
		const length = 60 / beats / 4;
		if (this.nextNote < now) this.nextNote = now + 0.05;
		for (; this.nextNote < now + AHEAD; this.nextNote += length, this.step += 1) {
			const at: Tone = { after: this.nextNote - now, out: this.band.gain };
			const sixteenth = this.step % 16;
			const bar = (this.step >> 4) % 4;
			const root = bass[bar];
			const slow = beats < 95;
			if (slow ? sixteenth === 0 || sixteenth === 10 : sixteenth % 4 === 0) this.tone(130, 0.2, "sine", 0.42, { ...at, to: 42 });
			if (sixteenth % 8 === 4) this.hiss(0.13, 1900, 0.16, "bandpass", at);
			if (sixteenth % 2 === (slow ? 0 : 1) || sixteenth % 4 === 2) this.hiss(0.035, 8000, sixteenth % 4 === 2 ? 0.075 : 0.035, "highpass", at);
			if ([0, 3, 6, 10, 13].includes(sixteenth)) this.tone(pitch(root), 0.19, "sawtooth", 0.085, at);
			if (slow ? sixteenth % 8 === 0 : sixteenth % 4 === 2) for (const note of chord) this.tone(pitch(root + 24 + note), slow ? 0.9 : 0.22, wave, 0.03, at);
			if ((this.step * 7 + bar) % 5 < 2) this.tone(pitch(root + 36 + TUNE[(this.step * 5 + bar * 3) % 8]), 0.16, "triangle", 0.032, at);
		}
	}

	dispose(): void {
		void this.context?.close();
		this.context = undefined;
		this.on = false;
	}
}
