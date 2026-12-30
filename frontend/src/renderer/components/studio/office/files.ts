// Fork addition (Crew). The office's files: models, light and pictures, read
// from the app itself and counted as they arrive.
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { AoError } from "../../../../../../packages/shared/telemetry/ao-error";

const ROOT = "../../../assets/office/";
const URLS = import.meta.glob<string>("../../../assets/office/**/*.{glb,bin,webp}", { eager: true, query: "?url", import: "default" });

export class OfficeFiles {
	private readonly stopped = new AbortController();
	private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
	private asked = 0;
	private arrived = 0;

	constructor(private readonly onArrived: (arrived: number, asked: number) => void) {}

	async bytes(path: string): Promise<ArrayBuffer> {
		const url = URLS[ROOT + path];
		if (!url) throw new AoError("STUDIO_OFFICE_FILE_MISSING", `The office has no file ${path}`);
		this.asked += 1;
		const answer = await fetch(url, { signal: this.stopped.signal });
		if (!answer.ok) throw new AoError("STUDIO_OFFICE_FILE_NOT_LOADED", `${path} did not load (${answer.status})`);
		const data = await answer.arrayBuffer();
		this.arrived += 1;
		this.onArrived(this.arrived, this.asked);
		return data;
	}

	async model(path: string): Promise<GLTF> {
		return this.loader.parseAsync(await this.bytes(`${path}.glb`), "");
	}

	/** A picture laid out as the models expect it; `tiled` ones repeat and stand the right way up. */
	async picture(path: string, { tiled = false, color = false } = {}): Promise<THREE.Texture> {
		const blob = new Blob([await this.bytes(`${path}.webp`)], { type: "image/webp" });
		const texture = new THREE.Texture(await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none", imageOrientation: tiled ? "flipY" : "from-image" }));
		texture.flipY = false;
		texture.anisotropy = 8;
		if (color) texture.colorSpace = THREE.SRGBColorSpace;
		if (tiled) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
		texture.needsUpdate = true;
		return texture;
	}

	/** Stops what is still on its way. */
	stop(): void {
		this.stopped.abort();
	}
}
