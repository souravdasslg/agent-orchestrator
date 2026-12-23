// Fork addition (Specs): where each file's neuron grows. Files of one folder grow near each other,
// and every new neuron joins the ones already there, so the network only ever spreads outwards.

export type Point = readonly [number, number, number];

export interface NeuronPlan {
	at: Point;
	joins: readonly number[];
}

export function seedOf(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	h ^= h >>> 15;
	h = Math.imul(h, 0x2c1b3c6d);
	h ^= h >>> 12;
	return (h >>> 0) / 4294967296;
}

export function randomFrom(seed: number): () => number {
	let s = Math.floor(seed * 4294967296) || 1;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] - b[2]) * 0.8);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

function inBall(random: () => number): [number, number, number] {
	const z = random() * 2 - 1;
	const turn = random() * Math.PI * 2;
	const r = Math.cbrt(random());
	const flat = Math.sqrt(1 - z * z);
	return [Math.cos(turn) * flat * r, Math.sin(turn) * flat * r, z * r];
}

export class NetworkPlan {
	readonly neurons: NeuronPlan[] = [];
	private readonly folders = new Map<string, Point>();

	add(path: string): NeuronPlan {
		const random = randomFrom(seedOf(path));
		const centre = this.folderCentre(folderOf(path));
		let best: Point = [0, 0, 0];
		let bestRoom = -1;
		for (let i = 0; i < 20; i += 1) {
			const [x, y, z] = inBall(random);
			const reach = 0.42 + i * 0.03;
			const at: Point = [centre[0] + x * reach, centre[1] + y * reach, centre[2] + z * reach];
			const out = Math.hypot(at[0], at[1], at[2]);
			const room = Math.min(0.46, ...this.neurons.map((n) => distance(n.at, at))) - Math.max(0, out - 1);
			if (room > bestRoom) {
				bestRoom = room;
				best = at;
			}
		}
		const near = this.neurons
			.map((n, i) => ({ i, far: distance(n.at, best) }))
			.sort((a, b) => a.far - b.far)
			.slice(0, 3);
		const joins = near.filter((n, i) => i === 0 || n.far < 0.62).map((n) => n.i);
		const plan = { at: best, joins };
		this.neurons.push(plan);
		return plan;
	}

	private folderCentre(folder: string): Point {
		const known = this.folders.get(folder);
		if (known) return known;
		const i = this.folders.size;
		const turn = i * 2.399963 + 0.6;
		const out = Math.min(0.72, 0.3 * Math.sqrt(i));
		const centre: Point = [Math.cos(turn) * out, Math.sin(turn) * out, Math.sin(i * 1.7) * 0.5];
		this.folders.set(folder, centre);
		return centre;
	}
}
