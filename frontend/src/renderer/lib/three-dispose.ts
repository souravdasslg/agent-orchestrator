// Fork addition: frees the GPU memory of everything in a three.js scene.
import * as THREE from "three";

/** Textures set as shader uniforms are not seen here; whoever made them frees them. */
export function disposeTree(root: THREE.Object3D): void {
	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		object.geometry.dispose();
		if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
		for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
			if (material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshStandardMaterial) material.map?.dispose();
			material.dispose();
		}
	});
}
